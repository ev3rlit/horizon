// One hand-authored study of the selected brick. No candidate search or adoption.
import { asset, assetPath } from '../reconstruction/assets.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import {
  context,
  read,
  dir,
  file,
  sha,
  build,
  bake,
  hash,
  policy,
  stats,
  validate,
  temp,
} from '../reconstruction/common.mjs'
import { decoded } from '../structure/score.mjs'
import { observeConditions } from '../../../scripts/composable-learning/conditions.mjs'
import { feedback } from '../../../scripts/composable-learning/residual.mjs'
import { observeStructure, checkStructure } from '../../../scripts/composable-learning/structure.mjs'

const d = 'docs/features/spatial-analysis/evidence-conditional'
const options = read(d + '/archive.json').options
const ref = (ref, port = 'value') => ({ ref, port })
const call = (use, as, options) => ({ use: use + '@1', options: { as, ...options } })
const multiply = (name, left, right) => call('combine', name, { op: 'multiply', left, right })

function recipe(stage) {
  const spec = read(file(3, 10)).spec
  const edit = spec.layers
  edit.push(
    {
      compose: [
        call('edgeBand', 'grout', { from: ref('courses', 'edge'), rangeM: [0.003, 0.009] }),
        multiply('wash', ref('grout'), 0.21),
      ],
      scaleSlope: { gain: 0.29 },
      fineSlope: { mask: ref('grout', 'outside'), relief: ref('dust'), depthM: 0.00016 },
      respond: { mask: ref('wash'), color: [0.57, 0.51, 0.42], roughness: 0.91 },
    },
    {
      compose: [call('number', 'wearWeight', { value: 0.14 })],
      respond: { mask: ref('wearWeight'), tiltDeg: [3, 19], roughness: 0.43 },
    },
  )
  if (stage === 1) return spec
  // First edit made every joint equally pale. Share a clay tone per brick, retain
  // the high frequency grain, and distinguish the long beds from the end joints.
  const [band, wear] = edit.splice(-2)
  band.compose.pop()
  delete band.respond
  band.compose.push(
    call('stripes', 'beds', { angle: Math.PI / 2, sizeM: 0.036, share: 0.41 }),
    call('remap', 'lightness', { from: ref('beds', 'mask'), source: [0, 1], target: [0.52, 0.34] }),
    multiply('wash', ref('grout'), ref('lightness')),
    call('remap', 'normalGain', { from: ref('grout'), source: [0, 1], target: [0.32, 0.125] }),
  )
  band.scaleSlope.gain = ref('normalGain')
  const clay = {
    compose: [
      call('blend', 'firing', {
        base: ref('courses', 'cellId'),
        top: ref('patina'),
        mode: 'alpha',
        opacity: 0.22,
      }),
      call('pigment', 'clay', {
        mask: ref('firing'),
        dark: [0.135, 0.066, 0.035],
        light: [0.52, 0.225, 0.092],
      }),
      call('remap', 'matteBody', { from: ref('firing'), source: [0, 1], target: [0.58, 0.92] }),
      call('number', 'dye', { value: 0.68 }),
    ],
    respond: { mask: ref('dye'), color: ref('clay'), roughness: ref('matteBody') },
  }
  const joint = {
    compose: [],
    respond: { mask: ref('wash'), color: [0.38, 0.36, 0.26], roughness: 0.91 },
  }
  edit.push(band, clay, joint, wear)
  if (stage === 2) return spec
  if (stage === 3) {
    band.compose[0].options.rangeM = [0.002, 0.007]
    band.compose[2].options.target = [0.66, 0.42]
    band.compose[4].options.target = [0.34, 0.15]
    const [firing, pigment, matte, dye] = clay.compose.map((c) => c.options)
    firing.top = ref('dust')
    firing.opacity = 0.38
    pigment.dark = [0.057, 0.073, 0.051]
    pigment.light = [0.6, 0.176, 0.061]
    matte.target = [0.36, 1.13]
    dye.value = 0.59
    joint.respond.color = [0.42, 0.38, 0.235]
    wear.respond.tiltDeg = [6, 19]
    wear.compose[0].options.value = 0.2
    return spec
  }
  throw Error('Unknown study')
}
validate()
const stage = Number(process.argv[2])
const ctx = context(3),
  seed = 101
const choice = read(dir + '/selection.json')[3]
assert.equal(choice.id, 'brick_4')
assert.equal(choice.sha256, sha(file(3, 10)))
const baseline = read(dir + '/brick_4-101.json').new
const frozen = decoded(temp + '/brick_4-new.f32', asset('base', 'brick_4'), baseline.sha256)
const spec = recipe(stage)
const doc = build(ctx, spec, seed)
const { surface, bytes } = bake(doc)
assert.deepEqual(surface.samples.heightM, frozen.samples.heightM)
const observed = await observeStructure(surface)
const structure = checkStructure(ctx.target.structure, observed)
const probes = { options, reference: await observeConditions(ctx.surface, options) }
const result = await feedback(
  ctx.surface,
  surface,
  policy,
  ctx.target.structure,
  observed,
  undefined,
  probes,
)
const prev = await observeConditions(frozen, options)
const rows = Object.fromEntries(result.rows.map((x) => [x.id, x]))
const primary = rows[ctx.run.primary].distance
assert.equal(primary, baseline.primary)
const output = {
  stage,
  seed,
  revision: ctx.surface.commit,
  hash: hash(bytes),
  digest: doc.bundle.digest,
  structure: structure.status,
  primary,
  ...stats(result.rows),
  lighting: {},
  metrics: {},
}
for (const light of options.lights) {
  const bands = ['mean', 'micro', 'meso', 'macro'].map((k) => rows['render.' + light + '.' + k])
  output.lighting[light] =
    bands.reduce((s, x) => s + x.distance, 0) / bands.reduce((s, x) => s + x.reference, 0)
}
for (const k of [
  'pbr.normalTV',
  'pbr.normalTilt',
  'pbr.tiltRoughness',
  'pbr.luminanceRoughness',
  'heightRoughness',
  'region.steep.tiltRoughness',
  'region.gentle.tiltRoughness',
  'region.steep.roughness',
  'region.gentle.roughness',
  'region.steep.directionalSD',
  'region.gentle.directionalSD',
  'render.diffuse.edgeX',
  'render.diffuse.edgeY',
  'render.directional.edgeX',
  'render.directional.edgeY',
]) {
  const x = rows[k]
  assert.equal(x.state, 'ok', k)
  const before = prev.rows[k]?.value ?? baseline.rows.find((r) => r.id === k).candidate
  output.metrics[k] = [x.reference, before, x.candidate]
}
for (const [id, value] of Object.entries({ ir: doc, report: output })) {
  const path =
    id === 'ir' ? assetPath('edits', 'brick-' + stage + '-ir') : d + '/brick-' + stage + '-report.json'
  if (process.argv.includes('--record'))
    writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  else assert.deepEqual(read(path), JSON.parse(JSON.stringify(value)))
}
console.log(JSON.stringify(output))
