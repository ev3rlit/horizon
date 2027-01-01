// Repository root: node --import tsx docs/features/spatial-analysis/material.probe.mjs
// Offline evaluation only. Never writes source samples, captures, IR or cache entries.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as material from '@everlight/rendering/material'
import * as catalog from '../../../examples/rendering/materials/catalog/index.ts'
import * as audit from '../procedural-material/catalog/audit.mjs'
import * as reference from '../procedural-material/catalog/improvement/reference.mjs'
import * as observations from '../procedural-material/catalog/improvement/observations.mts'
import * as light from '../procedural-material/catalog/improvement/light.mjs'
import * as structure from '../procedural-material/catalog/improvement/structure.mjs'

const root = process.env.PH04 || '.worktrees/procedural-material-03/artifacts/catalog/04'
const records = reference.lines('source.jsonl')
function load(id) {
  const source = reference.readReference(
    root,
    audit.rows.find((row) => row.asset_id === id),
  )
  const { evidence, set, alpha } = source
  const expected = records.find((row) => row.id === id)
  for (const key of ['pins', 'revision', 'binding', 'extentM', 'colorKey'])
    assert.deepEqual(evidence[key], expected[key], id + '/' + key)
  for (const key of [evidence.colorKey, 'Rough', 'nor_gl', 'heightPng']) {
    const file = key === 'heightPng' ? 'height.png' : key + '.jpg'
    const bytes = readFileSync(join(root, 'reference', id, file))
    assert.equal(reference.hash(bytes), expected.pins[key][0])
  }
  assert.ok(evidence.physical && set.heightM && set.normal && set.metallic)
  assert.ok(!alpha || alpha.every((x) => x === 1))
  assert.equal(set.width, 128)
  assert.equal(set.height, 128)
  return source
}

function unwrap(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

// Equal-area, valid, opaque cells only. The same expression reads both tails of each surface.
const inputs = {
  samples: z.array(z.strictObject({ h: z.number(), y: z.number(), r: z.number() })),
  lo: z.number(),
  hi: z.number(),
}
const source = operation.inputs(inputs)
function group(predicate) {
  const part = operation.collection.filter(source.samples, predicate)
  return operation.fields({
    count: operation.collection.count(part),
    y: operation.collection.avg(part, operation.field('y')),
    r: operation.collection.avg(part, operation.field('r')),
  })
}
const profile = operation.fields({
  low: group(operation.compare.atMost(operation.field('h'), source.lo)),
  high: group(operation.compare.atLeast(operation.field('h'), source.hi)),
})
const document = unwrap(operation.compile(profile, { inputs })).document
const plan = unwrap(operation.compile(JSON.parse(JSON.stringify(document)), { inputs }))
function conditional(set) {
  const y = observations.colorBand(set)
  const sorted = Float64Array.from(set.heightM).sort()
  const k = Math.floor(sorted.length / 5)
  const lo = sorted[k - 1],
    hi = sorted[sorted.length - k]
  if (!(lo < hi)) return null
  const samples = Array.from(set.heightM, (h, i) => ({ h, y: y[i], r: set.roughness[i] }))
  const { low, high } = unwrap(operation.execute(plan, { inputs: { samples, lo, hi } }))
  assert.ok(low.count >= k && high.count >= k)
  const { height, width, extentM } = set
  const mask = Uint8Array.from(set.heightM, (h) => Number(h <= lo))
  const components = structure.components(
    mask,
    width,
    height,
    extentM[0] / width,
    extentM[1] / height,
  ).length
  return { n: [low.count, high.count], y: high.y - low.y, r: high.r - low.r, components }
}

function project(id, ref) {
  const graph = material.createMaterialGraph({
    ...catalog.catalogHost,
    source: catalog.openCatalogEntry(id),
  })
  const base = graph.read()
  const extentM = ref.set.extentM
  assert.deepEqual(base.catalog.extentM, extentM)
  return (edits = []) => {
    const state = edits.length ? unwrap(graph.propose(edits, base.digest)) : base
    assert.equal(graph.read().digest, base.digest)
    assert.ok(state.valid && state.plan && state.lastGoodDigest === state.digest)
    assert.ok(state.plan.steps.every((step) => !step.reads.length && step.op !== 'imageMask'))
    const tile = material.bakeMaterial(state.plan.surface, { extentM, width: 128, height: 128 })
    const view = observations.tileValues(tile, extentM)
    assert.ok(view.alpha.every((x) => x === 1))
    return { digest: state.digest, raw: material.materialSamples(tile, extentM), ...view }
  }
}

function readout(ref, result) {
  const score = observations.evaluate(ref.set, result.set, result.alpha, ref.alpha)
  assert.ok(Number.isFinite(score.emss) && Number.isFinite(score.sphere))
  const {
    heightQ,
    normalQ,
    heightCorrelation,
    lumaEnergyTV,
    normalEnergyTV,
    referenceComponents,
    candidateComponents,
  } = score.diagnostics
  return {
    digest: result.digest,
    emss: score.emss,
    sphere: score.sphere,
    conditional: conditional(result.set),
    heightQ,
    normalQ,
    heightCorrelation,
    lumaEnergyTV,
    normalEnergyTV,
    referenceComponents,
    candidateComponents,
    appearance: score.scores[0],
    lighting: score.scores[6],
  }
}
const log = (key, value) => console.log(key, JSON.stringify(value))
const id = 'concrete_debris'
const ref = load(id)
const bake = project(id, ref)
const base = bake()
const baseline = readout(ref, base)
const target = conditional(ref.set)
assert.ok(target.r < 0 && target.y > 0)
log('reference', { extentM: ref.set.extentM, conditional: target })
log('base', baseline)

// Diagnostic only: break height/roughness registration without altering any marginal distribution.
const { width, roughness } = ref.set
const moved = {
  ...ref.set,
  roughness: roughness.map((_, i) => roughness[i - (i % width) + ((i + width / 2) % width)]),
}
assert.deepEqual(moved.roughness.slice().sort(), roughness.slice().sort())
const broken = material.compareMaterial(ref.set, moved)
assert.equal(broken.diagnostics.roughnessQ, 0)
assert.equal(broken.diagnostics.heightQ, 0)
assert.ok(broken.diagnostics.heightCorrelation > 0)
assert.equal(broken.emss, null)
const mismatch = conditional(moved)
assert.ok(mismatch.r > 0)
assert.equal(mismatch.y, target.y)
log('misregistered', {
  roughnessQ: broken.diagnostics.roughnessQ,
  heightCorrelation: broken.diagnostics.heightCorrelation,
  conditional: mismatch,
})

// Only rewire a port. No parameter sweep or search.
const inline = { op: 'inline', as: 'material' }
const connect = {
  op: 'connect',
  as: 'pores',
  input: 'amount',
  from: { ref: 'pigmentGrain', port: 'value' },
}
for (const seed of [7, 8, 9]) {
  const edits = seed === 7 ? [] : [{ op: 'set', as: 'material', input: 'seed', value: seed }]
  const control = edits.length ? bake(edits) : base
  assert.deepEqual(bake([...edits, inline]).set, control.set)
  const shared = bake([...edits, inline, connect])
  for (const name of ['color', 'roughness', 'metallic'])
    assert.deepEqual(control.set[name], shared.set[name])
  const before = control === base ? baseline : readout(ref, control)
  const after = readout(ref, shared)
  if (control !== base) log('base-' + seed, before)
  log('shared-' + seed, after)
  assert.equal(after.emss > before.emss, seed === 7)
  assert.ok(before.conditional.y < after.conditional.y && after.conditional.y < target.y)
  assert.ok(after.normalEnergyTV > before.normalEnergyTV)
}

// A fixed offset from a prior development run. Check every output pixel directly.
const shift = bake([
  {
    op: 'add',
    use: 'displace@1',
    as: 'shift',
    options: {
      from: { ref: 'material', port: 'value' },
      amount: 0.5,
      amplitudeM: 0,
      gain: 1,
      datumM: -0.001336,
    },
  },
  { op: 'output', as: 'shift' },
])
const shifted = readout(ref, shift)
log('offset', shifted)
const raw = [base, shift].map((c) => material.compareMaterial(ref.set, c.raw))
assert.ok(
  raw.every(
    (r) => r.status === 'incomplete' && r.emss === null && r.reasons.includes('capture.missing'),
  ),
)
assert.ok(Math.abs(raw[1].diagnostics.heightQ - raw[0].diagnostics.heightQ) < 1e-9)
log(
  'without datum correction',
  raw.map((r) => r.diagnostics.heightQ),
)
assert.ok(
  shifted.heightQ < baseline.heightQ && shifted.emss > baseline.emss && shifted.sphere > baseline.sphere,
)
assert.deepEqual(shifted.conditional, baseline.conditional)
assert.notEqual(shifted.candidateComponents, baseline.candidateComponents)
for (const k of ['color', 'roughness', 'metallic', 'normal']) assert.deepEqual(shift.set[k], base.set[k])
for (const shape of ['plane', 'sphere']) {
  const witness = light.captures(ref.set, shape, ref.alpha)
  const original = light.captures(base.set, shape, base.alpha)
  const offset = light.captures(shift.set, shape, shift.alpha)
  assert.deepEqual(original.mask, witness.mask)
  assert.deepEqual(original, offset)
  const changedPixels = []
  for (const k of ['diffuse', 'directional', 'hdri']) {
    assert.ok(original[k].some((x) => x !== 0))
    let changed = 0
    for (let i = 0; i < original.mask.length; i++) {
      if (original.mask[i] && [0, 1, 2].some((c) => original[k][3 * i + c] !== offset[k][3 * i + c]))
        changed++
    }
    changedPixels.push(changed)
  }
  log(shape, { occupied: original.mask.reduce((a, b) => a + b, 0), changedPixels })
}
assert.equal(conditional({ ...base.set, heightM: new Float32Array(128 ** 2) }), null)

for (const key of ['concrete_wall_009', 'aerial_beach_03']) {
  const extra = load(key)
  const candidate = project(key, extra)()
  log(key, {
    extentM: extra.set.extentM,
    reference: conditional(extra.set),
    base: readout(extra, candidate),
  })
}
