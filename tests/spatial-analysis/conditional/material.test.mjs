import { asset } from '../reconstruction/assets.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  bakeMaterial,
  materialPrimitives,
  materialBake,
  restoreMaterialGraph,
  restoreMaterial,
  surface,
  field,
} from '@everlight/rendering/material'
import { author, openAuthoring } from '../../../scripts/composable-learning/author.mjs'
import { observeConditions } from '../../../scripts/composable-learning/conditions.mjs'
import { observeStructure } from '../../../scripts/composable-learning/structure.mjs'
import { assembleLayers } from '../../../scripts/composable-learning/layers.mjs'
import { bake, hash } from '../dev04/surface.mjs'
import { observation, policy, report, trial, target, sketch, seam, coat, grain } from './example.mjs'

const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
const read = (id) =>
  JSON.parse(readFileSync('docs/features/spatial-analysis/evidence-conditional/' + id + '.json', 'utf8'))
const near = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < eps, actual + ' vs ' + expected)
const ref = (ref, port = 'value') => ({ ref, port })
const grid = { width: 64, height: 64, extentM: [1, 1] }
const surfaceOf = (bundle) => restoreMaterialGraph(bundle, host, bundle.digest).read().plan.surface
const metric = (run, id) => run.measured.rows.find((r) => r.id === id)

test('the final plank keeps the face grain without the periodic vertical grooves', async () => {
  const { shape, coat, layers } = read('../evidence-reconstruction/m3-9').spec
  const [, , space, grain, rings, blend] = shape.compose
  // On the face, the old multiply blend was 1 + opacity * (rings - 1).
  shape.compose = [
    space,
    grain,
    rings,
    {
      use: 'remap@1',
      options: {
        as: blend.options.as,
        from: blend.options.top,
        source: [0, 1],
        target: [1 - blend.options.opacity, 1],
      },
    },
  ]
  const doc = asset('edits', 'brown_planks_03')
  assert.equal(assembleLayers(shape, coat, layers, 101).digest, doc.bundle.digest)
  const { surface } = bake(doc)
  const structure = await observeStructure(surface)
  assert.equal(structure.axes[0].pitch, null)
  const lights = ['diffuse', 'directional', 'studio']
  const { rows } = await observeConditions(surface, { lights })
  for (const k of lights) {
    const line = rows['render.' + k + '.linesX']
    assert.equal(line.state, 'ok')
    assert.ok(line.value < 0.04)
  }
})

test('measured population and lighting differences guide a fixed sequence of edits without changing pitch', async () => {
  const run = await trial()
  const { base, plain, border, fine, shaded } = run
  assert.equal(plain.review.status, 'fail')
  assert.equal(shaded.review.status, 'pass')
  for (const stage of [plain, border, fine, shaded]) {
    assert.equal(stage.structure.status, 'pass')
    assert.equal(stage.anchor, base.declaration.bundle.digest)
    for (const k of ['geometry.pitch0', 'geometry.pitch1']) assert.equal(metric(stage, k).drift, 0)
  }
  assert.ok(metric(border, 'region.edge.height').distance < metric(plain, 'region.edge.height').distance)
  const b = bake(border.declaration).surface.samples,
    f = bake(fine.declaration).surface.samples
  const shadedSamples = bake(JSON.parse(JSON.stringify(shaded.declaration))).surface.samples
  assert.deepEqual(f.heightM, b.heightM)
  assert.deepEqual(shadedSamples.heightM, b.heightM)
  assert.deepEqual(shadedSamples.normal, f.normal)
  assert.notDeepEqual(f.normal, b.normal)
  assert.deepEqual(f.roughness, b.roughness)
  assert.ok(metric(fine, 'region.face.tilt').distance < 0.01)
  assert.ok(metric(fine, 'pbr.normalTV').distance < 0.12)
  assert.equal(metric(plain, 'region.edge.tiltRoughness').state, 'need')
  assert.equal(metric(shaded, 'region.edge.tiltRoughness').change, null)
  assert.ok(metric(shaded, 'region.edge.tiltRoughness').candidate < 0)
  assert.ok(metric(shaded, 'region.face.tiltRoughness').candidate > 0)
  for (const light of observation.lights) {
    const row = metric(shaded, 'render.' + light + '.edgeX')
    assert.ok(row.distance < 0.005)
    assert.ok(row.support.candidate.nonzero > 16)
    near(row.change, row.distance - metric(base, row.id).distance)
    assert.ok(row.change < 0)
  }
  assert.doesNotMatch(
    JSON.stringify(shaded.declaration),
    /analytic-tile|"heightM":\[|imageMask|observations|samples"/,
  )
  assert.deepEqual(report(run).stages, read('synthetic').stages)
})

test('host-pinned probes cannot be changed through returned values or producer actions', async () => {
  const options = structuredClone(observation)
  const session = await openAuthoring(target(), { observation: options, seed: 17, policy })
  options.regions.length = 0
  session.observation.reference.rows['region.edge.tilt'].value = 777
  await session.send({
    op: 'hypothesis',
    hypothesis: 'periodic',
    alternative: 'random',
    falsifier: 'pitch',
  })
  await assert.rejects(session.send({ ...sketch, observation: options }))
  assert.ok(metric(await session.send(sketch), 'region.edge.tilt').reference < 1)
  const listed = await author('conditions')
  for (const use of Object.keys(listed.functions))
    assert.equal((await session.send({ op: 'inspect', use })).use, use)
  assert.equal((await author('inspect', { use: 'edgeBand@1' })).inputs.from, 'field/m')
  await assert.rejects(
    openAuthoring(target(), { seed: 1, observation: { lights: ['studio', 'studio'] } }),
  )
})

test('missing, estimated, constant and under-supported inputs remain distinguishable', async () => {
  const s = target()
  delete s.samples.metallic
  const missing = await observeConditions(s, observation)
  assert.equal(missing.rows['render.directional.mean'].state, 'need')
  assert.equal(missing.rows['region.face.luminance'].state, 'ok')
  s.evidence = { roughness: 'estimated' }
  const estimated = await observeConditions(s, observation)
  assert.equal(estimated.rows['region.edge.roughness'].reason, 'estimated')
  assert.equal(estimated.rows['region.edge.tilt'].state, 'ok')
  const small = await observeConditions(target(), { ...observation, minSamples: 20000 })
  assert.equal(small.rows['region.face.tilt'].reason, 'support')
  assert.equal(small.rows['render.diffuse.edgeX'].reason, 'support')
  const inverse = await observeConditions({ ...target(), normalY: 'down' }, observation)
  assert.equal(inverse.rows['render.diffuse.mean'].reason, 'normalAxis')
  const matte = target()
  matte.samples.roughness.fill(0.5)
  assert.equal(
    (await observeConditions(matte, observation)).rows['region.edge.tiltRoughness'].reason,
    'constant',
  )
})

test('conditional color and roughness stay local, reject incompatible units and cannot read future fields', () => {
  const build = (edits) => assembleLayers(sketch.shape, coat, edits, 17)
  const base = bakeMaterial(surfaceOf(build([])), grid)
  const masked = {
    compose: [seam.compose[0]],
    respond: { mask: ref('joint'), roughness: 0, color: [0, 0, 0] },
  }
  const tile = bakeMaterial(surfaceOf(build([masked])), grid)
  let changed = 0,
    untouched = 0
  for (let i = 0; i < grid.width * grid.height; i++) {
    const a = restoreMaterial(base, i),
      b = restoreMaterial(tile, i)
    near(a.heightM, b.heightM)
    if (a.roughness === b.roughness) {
      untouched++
      assert.deepEqual(a.color, b.color)
    } else {
      changed++
      assert.ok(b.roughness < a.roughness)
      near(b.roughness / a.roughness, b.color[0] / a.color[0])
    }
  }
  assert.ok(changed > 0 && untouched > 0)
  const wrong = structuredClone(masked)
  wrong.compose[0].options.from = ref('grid', 'tile')
  assert.throws(() => build([wrong]))
  assert.throws(() => build([{ compose: [], respond: { mask: ref('joint'), roughness: 0.1 } }, masked]))
  assert.throws(() => build([{ compose: [], respond: { mask: ref('grid', 'tile') } }]))
  assert.throws(() => build([grain]))
  const contour = {
    compose: [
      { use: 'contourDistance@1', options: { as: 'dist', from: ref('grid', 'tile'), level: 0.5 } },
      { use: 'edgeBand@1', options: { as: 'near', from: ref('dist'), rangeM: [0.001, 0.01] } },
    ],
    respond: { mask: ref('near'), color: [1, 0, 0] },
  }
  assert.notDeepEqual(bakeMaterial(surfaceOf(build([contour])), grid).planes[0], base.planes[0])
})

test('slope scaling preserves height, squared unresolved variance and the original tangent basis', () => {
  const shape = surface.of({
    relief: field.remap(field.fbm({ size: 0.003, octaves: 3, seed: 9 }), [-1, 1]),
    depth: 0.004,
  })
  const before = restoreMaterial(bakeMaterial(shape, grid), 0)
  const after = restoreMaterial(bakeMaterial(surface.scaleSlope(shape, 0.4), grid), 0)
  assert.ok(before.lost > 0)
  near(after.lost, before.lost * 0.16)
  near(after.heightM, before.heightM)
  const source = surfaceOf(
    assembleLayers(sketch.shape, coat, [seam, grain, { compose: [], scaleSlope: { gain: 0.4 } }], 17),
  )
  const tap = surface.with(source, { roughness: surface.normalCosine(source) })
  const tile = bakeMaterial(tap, grid)
  for (let i = 0; i < grid.width * grid.height; i++) {
    const v = restoreMaterial(tile, i)
    near(v.roughness, 1 / Math.hypot(1, v.slope[0], v.slope[1]))
  }
  assert.equal(materialBake('conditional', tap, { ...grid, mode: 'bake' }).planes.length, 4)
})

test('all manual edits replay from closed IR with identical height and four-plane hashes', () => {
  const previous = asset('base', 'brick_4')
  const frozen = bake(previous).surface.samples
  for (const stage of [1, 2, 3]) {
    const doc = asset('edits', 'brick-' + stage + '-ir')
    const report = read('brick-' + stage + '-report')
    const { bytes, surface } = bake(doc)
    assert.equal(hash(bytes), report.hash)
    assert.equal(report.structure, 'pass')
    assert.deepEqual(surface.samples.heightM, frozen.heightM)
    assert.equal(
      materialBake('brick', surfaceOf(doc.bundle), { ...doc.render, mode: 'bake' }).planes.length,
      4,
    )
  }
})
