// Diagnostic samples only. No reference images, asset generation or writes.
import assert from 'node:assert/strict'
import {
  createMaterialGraph,
  materialPrimitives,
  materialPalette,
  gradeMaterial,
  materialConditions,
  materialPageLayout,
  materialReferences,
  materialReferenceSchema,
  evaluateMaterialOptics,
  opticalSurface,
  surface,
  scatteringWeights,
  restoreMaterial,
} from '@everlight/rendering/material'
import { glassParameters } from '@everlight/rendering/features'
import { functions, functionPalette } from '../../../../examples/rendering/materials/recipes.ts'
import { wallReference } from '../../../../examples/rendering/materials/reference.ts'
import { rows, groups, inventory } from './audit.mjs'
const ok = (result) => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const config = { functions: materialPrimitives, palette: materialPalette }
const add = (id, as, options = {}) => ({ op: 'add', use: id + '@1', as, options })
const ref = (ref, port = 'value') => ({ ref, port })
const extentM = [0.32, 0.32]
const grid = { width: 128, height: 128, extentM, region: { x: 42, y: 53, width: 4, height: 3 } }
const valid = (graph) => assert.equal(graph.read().valid, true, JSON.stringify(graph.read().issues))
const samples = (graph, g = grid) => ok(graph.inspect('finish', 'value', g))
const used = new Set(),
  origins = new Set(),
  recipes = new Set()
let nonConstant = 0,
  accepted = 0
const failed = [],
  byFamily = {},
  flatCrops = {}
const redCount = (tile) => new Set(Array.from(tile.planes[0]).filter((_, i) => i % 4 === 0)).size
for (const [key, , , n, field, modifiers] of groups) {
  const [op, port] = field.split('.')
  const graph = createMaterialGraph({ ...config, finish: 'sample' })
  const range = ['noise', 'fractal', 'gabor'].includes(op) ? [-1, 1] : [0, 1]
  const steps = [
    add(op, 'layout'),
    add('remap', 'coverage', { from: ref('layout', port), source: range, target: [0.05, 0.95] }),
    add('pigment', 'dye', { mask: ref('coverage') }),
    add('surface', 'base', {
      color: ref('dye'),
      relief: ref('coverage'),
      depthM: 0.002,
      roughness: 0.62,
    }),
  ]
  let root = 'base'
  for (const [j, fx] of modifiers.split(' ').entries()) {
    steps.push(add(fx, 'effect' + j, { from: ref(root) }))
    root = 'effect' + j
  }
  // A public high-level composition must still work as the input to a new one.
  steps.push(add('tint', 'finish', { from: ref(root), gain: 0.9 }), { op: 'output', as: 'finish' })
  ok(graph.apply(steps))
  valid(graph)
  const before = samples(graph)
  const serialized = JSON.stringify(graph.save())
  recipes.add(serialized)
  const copy = createMaterialGraph({ ...config, source: serialized })
  valid(copy)
  assert.deepEqual(samples(copy), before)
  const initial = copy.read().digest
  ok(copy.apply({ op: 'set', as: 'finish', input: 'gain', value: 0.4 }))
  assert.notDeepEqual(samples(copy), before)
  ok(copy.undo())
  assert.equal(copy.read().digest, initial)
  assert.deepEqual(samples(copy), before)
  for (const c of graph.read().calls) used.add(c.use)
  for (const step of graph.read().plan.steps) origins.add(step.op)
  if (redCount(before) > 1) nonConstant++
  else flatCrops[key] = redCount(samples(graph, { width: 32, height: 32, extentM }))
  let passed = 0
  for (const row of rows.filter((r) => r.family === key)) {
    const extentM = [row.width_mm / 1000, row.height_mm / 1000]
    const result = graph.inspect('finish', 'value', { ...grid, extentM })
    if (!result.ok) {
      failed.push([row.asset_id, result.error.code, result.error.message])
      continue
    }
    const tile = result.value
    assert.equal(tile.planes.length, 4)
    assert.ok(
      tile.planes.every((p) => p.length === 48 && p.every(Number.isFinite)),
      row.asset_id,
    )
    assert.ok(Number.isFinite(restoreMaterial(tile, 0).heightM))
    passed++
  }
  accepted += passed
  byFamily[key] = [passed, Number(n)]
}
assert.equal(accepted + failed.length, 878)
assert.deepEqual(
  failed.map((a) => a[0]),
  inventory.extentOutsideBake,
)
assert.equal(recipes.size, groups.length)

// Inventory size and graph depth are independent. All these stand-ins have the
// same deliberately trivial body, and are never used as per-asset recipes.
const single = (id, use = 'surface@1', defaults = true) => ({
  use: id + '@1',
  inputs: {},
  body: {
    version: 1,
    compose: [
      {
        use,
        options: {
          as: 'base',
          ...structuredClone(defaults ? (materialPalette[use]?.defaults ?? {}) : {}),
        },
      },
    ],
  },
  outputs: { value: { ref: 'base', port: 'value' } },
})
const inspectLibrary = (definitions) => {
  const project = createMaterialGraph({ ...config, finish: 'catalog', definitions })
  ok(
    project.apply([
      { op: 'add', use: definitions.at(-1).use, as: 'finish', options: {} },
      { op: 'output', as: 'finish', port: 'value' },
    ]),
  )
  valid(project)
  const source = JSON.stringify(project.save())
  const reopened = createMaterialGraph({ ...config, source })
  valid(reopened)
  assert.equal(reopened.read().definitions.length, definitions.length)
  const small = { width: 8, height: 8, extentM: [1, 1] }
  const tile = samples(project, small)
  assert.deepEqual(tile, samples(reopened, small))
  return { bytes: Buffer.byteLength(source), tile }
}
const standIns = rows.map((r) => single('study.' + r.asset_id))
const one = inspectLibrary(standIns.slice(-1))
const all = inspectLibrary(standIns)
assert.deepEqual(one.tile, all.tile)
assert.throws(
  () => inspectLibrary(Array.from({ length: 1025 }, (_, j) => single('study.' + j))),
  (e) => e.issues?.[0]?.code === 'too_big' && e.issues[0].maximum === 1024,
)
const chain = Array.from({ length: 16 }, (_, j) =>
  single('stack.' + j, j > 0 ? 'stack.' + (j - 1) + '@1' : 'surface@1'),
)
assert.deepEqual(inspectLibrary(chain.slice(0, 15)).tile, one.tile)
assert.throws(
  () => inspectLibrary(chain),
  (e) => e.data?.code === 'render.material.variant',
)
const bare = createMaterialGraph({
  ...config,
  finish: 'catalog',
  definitions: [single('emptyOptions', 'surface@1', false)],
})
ok(bare.apply([add('emptyOptions', 'finish'), { op: 'output', as: 'finish', port: 'value' }]))
assert.equal(bare.read().valid, false)
assert.equal(bare.read().issues[0].code, 'schema.invalid')
const libraryCheck = {
  oneDefinitionBytes: one.bytes,
  allStandInsBytes: all.bytes,
  identicalSample: true,
  acceptedChain: 15,
  rejectedChain: 16,
  rejectedCount: 1025,
  missingDefaults: bare.read().issues[0].code,
}

// A scalar with the wrong unit must not be silently consumed as coverage.
const units = createMaterialGraph({ ...config, finish: 'units' })
const mismatch = units.apply([
  add('tilePattern', 'tile'),
  add('pigment', 'dye', { mask: ref('tile', 'edge') }),
  add('surface', 'base', { color: ref('dye') }),
  { op: 'output', as: 'base' },
])
const unitError = mismatch.ok ? units.read().issues[0] : mismatch.error
assert.ok(unitError && !units.read().valid)
assert.equal(unitError.code, 'render.material.port')
const limit = createMaterialGraph({ ...config, finish: 'limit' })
ok(limit.apply([add('surface', 'finish'), { op: 'output', as: 'finish' }]))
const rejected = (g) => {
  const r = limit.inspect('finish', 'value', g)
  assert.equal(r.ok, false)
  return r.error.code
}
const resolution = rejected({ ...grid, width: 16384 })
const memory = rejected({ width: 4096, height: 4096, extentM, budgetBytes: 256 * 1024 ** 2 })
assert.equal(resolution, 'render.parameter')
assert.equal(memory, 'render.material.budget')
const missingDigest = materialReferenceSchema.safeParse({
  ...wallReference,
  fileDigests: { color: rows[0].files_hash },
})
assert.equal(missingDigest.success, false)
assert.throws(() =>
  materialReferences(
    [wallReference, { ...wallReference, assetId: 'crop', split: 'holdout' }],
    ['concrete'],
  ),
)
assert.equal(gradeMaterial([100, 100, 100, 100, null, 100, 100]).status, 'incomplete')

// Inspect built-in expansion and reuse in a project that already supplies a wet finish.
const project = { functions, palette: functionPalette, finish: 'example' }
const g = createMaterialGraph(project)
ok(
  g.apply([
    add('rust', 'metal', { seed: 7 }),
    add('wet', 'finish', { from: ref('metal'), residual: 0, amount: 1 }),
    { op: 'output', as: 'finish' },
  ]),
)
const rain = (x) => samples(g, { ...grid, inputs: { 'weather.rain': x } })
const dry = rain(0),
  wet = rain(1)
assert.notDeepEqual(dry, wet)
ok(g.apply({ op: 'inline', as: 'metal' }))
valid(g)
assert.deepEqual(rain(0), dry)
assert.deepEqual(rain(1), wet)

// One ratio field, two substrates, no project functions. Extract once, save,
// change the substrate and unfold. The mask remains the same in both cases.
const panel = createMaterialGraph({ ...config, finish: 'chip' })
ok(
  panel.apply([
    add('cells', 'cells', { sizeM: 0.024 }),
    add('remap', 'mark', { from: ref('cells', 'random'), source: [0, 1], target: [0.1, 0.9] }),
    add('surface', 'substrate', { color: [0.66, 0.31, 0.12], metallic: 1, roughness: 0.3 }),
    add('surface', 'glaze', { color: [0.14, 0.41, 0.3], metallic: 0, roughness: 0.55 }),
    add('coat', 'finish', { base: ref('substrate'), top: ref('glaze'), share: ref('mark') }),
    { op: 'output', as: 'finish' },
  ]),
)
valid(panel)
const rawMetal = samples(panel)
ok(panel.apply({ op: 'extract', use: 'coverageTest@1', as: 'cover', calls: ['cells', 'mark'] }))
const fork = createMaterialGraph({ ...config, source: JSON.stringify(panel.save()) })
const mask = () => ok(fork.inspect('cover', undefined, grid))
const field = mask()
assert.deepEqual(samples(fork), rawMetal)
ok(fork.apply({ op: 'set', as: 'substrate', input: 'metallic', value: 0 }))
assert.deepEqual(field, mask())
const nonMetal = samples(fork)
assert.notDeepEqual(nonMetal, rawMetal)
assert.deepEqual(nonMetal.planes[2], rawMetal.planes[2])
assert.notEqual(restoreMaterial(nonMetal, 0).metallic, restoreMaterial(rawMetal, 0).metallic)
assert.deepEqual(samples(panel), rawMetal)
ok(fork.apply({ op: 'inline', as: 'cover' }))
assert.deepEqual(samples(fork), nonMetal)

const plate = surface.of({ color: [0.3, 0.2, 0.1], roughness: 0.4 })
const sample = { cosine: 0.6, azimuth: 0.4, wavelengthNm: 550, albedo: 0.4 }
const thin = { kind: 'thin', weight: 1, thicknessM: 0.003, absorption: 40, ior: 1.5 }
const scatter = { kind: 'subsurface', weight: 1, radiusM: 0.001, thicknessM: 0.002 }
const coat = { kind: 'coat', weight: 0.8, roughness: 0.15 }
const polar = [{ kind: 'anisotropic', weight: 0.9, roughness: 0.2, axis: [1, 1] }]
const energy = (list, s = sample) => evaluateMaterialOptics(list, s)
const unsupported = []
for (const list of [[thin], [coat, scatter], polar]) {
  assert.throws(
    () => opticalSurface(plate, list),
    (e) => {
      unsupported.push(e.data.code)
      return e.data.code === 'render.material.unsupported'
    },
  )
}
assert.equal(opticalSurface(plate, []), plate)
assert.ok(opticalSurface(plate, [coat]))
assert.ok(opticalSurface(plate, [scatter]))
assert.ok(energy([thin]).transmitted > energy([{ ...thin, thicknessM: 0.01 }]).transmitted)
assert.notDeepEqual(energy([coat, scatter]), energy([scatter, coat]))
assert.notDeepEqual(energy(polar), energy(polar, { ...sample, azimuth: 1.7 }))
assert.equal(energy([thin]).transmitted, energy([thin], { ...sample, wavelengthNm: 430 }).transmitted)
const weights = scatteringWeights(0.002, [0, 0.001, 0.003])
assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 1e-9)
assert.equal(
  glassParameters({ transmission: 1, ior: 1.5, thickness: 0.003, absorption: [40, 15, 5] }).length,
  8,
)
const gem = energy([{ ...thin, ior: 2.4 }])
assert.ok(gem.reflected > energy([thin]).reflected)
const liquid = energy([{ ...thin, ior: 1.333 }])
assert.ok(liquid.reflected < energy([thin]).reflected)
assert.deepEqual(
  failed.map((x) => x[1]),
  ['render.parameter'],
)
const statusEffects = {
  weathered: 'weathering',
  cracked: 'crack',
  worn: 'microScratch',
  clean: null,
  damaged: 'chipping',
  mossy: 'moss',
  painted: 'paint',
  dirty: 'dirt',
  rusted: 'corrosion',
}
assert.deepEqual(Object.keys(inventory.conditions).sort(), Object.keys(statusEffects).sort())
for (const fx of Object.values(statusEffects)) {
  if (!fx) continue
  const check = createMaterialGraph({ ...config, finish: 'control' })
  const controls = [add('substrate', 'base'), add(fx, 'finish', { from: ref('base') })]
  assert.equal(check.apply([...controls, { op: 'output', as: 'finish' }]).ok, false)
  ok(check.apply([...controls, { op: 'output', as: 'finish', port: 'value' }]))
  valid(check)
  assert.ok(samples(check).planes.every((p) => p.every(Number.isFinite)))
}
const representative = materialConditions('holdout')
const full = materialConditions('holdout', 'full')
assert.equal(new Set(representative.map((r) => r.id)).size, 1800)
assert.equal(new Set(full.map((r) => r.id)).size, 21600)
const page = materialPageLayout({ coarsest: 6 })
assert.equal(page.width, 8192)
assert.throws(
  () => materialPageLayout({ coarsest: 7 }),
  (e) => e.data.code === 'render.parameter',
)
console.log(
  JSON.stringify(
    {
      node: process.version,
      inventory,
      engineFunctions: Object.keys(materialPrimitives).length,
      projectFunctions: Object.keys(functions).length,
      projectDefinitions: Object.keys(functions).filter((k) => functions[k].definition),
      sampled: accepted,
      failed,
      byFamily,
      serializedGraphs: recipes.size,
      libraryCheck,
      distinctFieldPorts: new Set(groups.map((g) => g[4])).size,
      distinctFieldFunctions: new Set(groups.map((g) => g[4].split('.')[0])).size,
      distinctEffects: new Set(groups.flatMap((g) => g[5].split(' '))).size,
      roundTripsAndUndos: groups.length,
      varyingRedInControlCrop: nonConstant,
      redLevelsOnFullGridForFlatCrops: flatCrops,
      used: [...used].sort(),
      planOps: [...origins].sort(),
      statusEffects,
      coverageAcrossSubstrates: true,
      inlineWetDry: g.read().calls.length,
      perCandidate: { representative: representative.length, full: full.length },
      page,
      negatives: { unit: unitError.code, resolution, memory, unsupported },
      optics: {
        threeMm: energy([thin]),
        tenMm: energy([{ ...thin, thicknessM: 0.01 }]),
        gem,
        liquid,
        coatScatter: energy([coat, scatter]),
        scatterCoat: energy([scatter, coat]),
        weights,
      },
    },
    null,
    2,
  ),
)
