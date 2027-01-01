// Existing public Operation IR, expressed once for two domains. Equal-area cells only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import * as engine from 'everlight-engine'
import * as observation from 'everlight-engine/observation'
import * as operation from 'everlight-engine/operation'
import * as material from '@everlight/rendering/material'
import * as audit from '../procedural-material/catalog/audit.mjs'
import * as reference from '../procedural-material/catalog/improvement/reference.mjs'
import * as observations from '../procedural-material/catalog/improvement/observations.mts'
import * as catalog from '../../../examples/rendering/materials/catalog/index.ts'

function read(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const copy = (x) => JSON.parse(JSON.stringify(x))
const inputs = {
  cells: z.array(
    z.strictObject({ i: z.int(), j: z.int(), h: z.number(), v: z.number(), valid: z.boolean() }),
  ),
  x0: z.int(),
  x1: z.int(),
  y0: z.int(),
  y1: z.int(),
}
const source = operation.inputs(inputs)
const inRange = (key, a, b) =>
  operation.logic.and(
    operation.compare.atLeast(operation.field(key), a),
    operation.compare.below(operation.field(key), b),
  )
const crop = operation.collection.filter(
  source.cells,
  operation.logic.and(
    inRange('i', source.x0, source.x1),
    inRange('j', source.y0, source.y1),
    operation.compare.equals(operation.field('valid'), true),
  ),
)
const tails = copy(
  operation.lambda(['pairs'], ({ pairs }) => {
    const k = operation.math.floor(operation.math.divide(operation.collection.count(pairs), 5))
    const low = operation.collection.limit(
      operation.collection.sortBy(pairs, operation.collection.asc('h')),
      k,
    )
    const high = operation.collection.limit(
      operation.collection.sortBy(pairs, operation.collection.desc('h')),
      k,
    )
    const cuts = operation.fields({
      lo: operation.collection.max(low, operation.field('h')),
      hi: operation.collection.min(high, operation.field('h')),
    })
    // Bind cut points once in an outer row, before scanning the selected cells.
    return operation.logic.choose(
      operation.compare.above(k, 0),
      operation.collection.first(
        operation.collection.map(operation.list(cuts), (limits) => {
          const lo = operation.lookup(limits, 'lo'),
            hi = operation.lookup(limits, 'hi')
          const left = operation.collection.filter(
            pairs,
            operation.compare.atMost(operation.field('h'), lo),
          )
          const right = operation.collection.filter(
            pairs,
            operation.compare.atLeast(operation.field('h'), hi),
          )
          const mean = (rows) => operation.collection.avg(rows, operation.field('v'))
          return operation.logic.choose(
            operation.compare.below(lo, hi),
            operation.fields({
              lo,
              hi,
              lowN: operation.collection.count(left),
              highN: operation.collection.count(right),
              low: mean(left),
              high: mean(right),
              delta: operation.math.subtract(mean(right), mean(left)),
            }),
            null,
          )
        }),
      ),
      null,
    )
  }),
)
const expression = operation.fields({
  n: operation.collection.count(crop),
  tails: operation.invoke(tails, crop),
})
const document = JSON.stringify(read(operation.compile(expression, { inputs })).document)
const plan = read(operation.compile(JSON.parse(document), { inputs }))
function execute(cells, side, columns = side) {
  return read(operation.execute(plan, { inputs: { cells, x0: 0, x1: columns, y0: 0, y1: side } }))
}

// Independent reference: a single ordered list, index cuts, then walk the runs of equal height.
function expected(rows, columns) {
  const sorted = rows.filter((r) => r.valid && r.i < columns).sort((a, b) => a.h - b.h)
  const n = sorted.length,
    k = Math.floor(n / 5)
  if (!k || sorted[k - 1].h === sorted[n - k].h) return { n, tails: null }
  const lo = sorted[k - 1].h,
    hi = sorted[n - k].h
  let lowN = k,
    highN = k
  while (sorted[lowN].h === lo) lowN++
  while (sorted[n - 1 - highN].h === hi) highN++
  const low = sorted.slice(0, lowN).reduce((sum, r) => sum + r.v, 0) / lowN
  const high = sorted.slice(-highN).reduce((sum, r) => sum + r.v, 0) / highN
  return { n, tails: { lo, hi, lowN, highN, low, high, delta: high - low } }
}
function near(x, y, e = 1e-11) {
  assert.ok(Number.isFinite(x) && Math.abs(x - y) <= e, JSON.stringify({ x, y, e }))
}
let extractions = 0
const results = {}
function check(key, cells, side, columns = side) {
  const a = execute(cells, side, columns)
  extractions++
  const b = expected(cells, columns)
  if (!b.tails) assert.deepEqual(a, b)
  else {
    assert.equal(a.n, b.n)
    for (const name of ['lo', 'hi', 'lowN', 'highN']) assert.equal(a.tails[name], b.tails[name])
    for (const name of ['low', 'high', 'delta']) near(a.tails[name], b.tails[name])
  }
  assert.deepEqual(copy(a), a)
  results[key] = a
  return a.tails
}
function pair(side, height, measure) {
  assert.equal(height.length, side * side)
  assert.equal(height.length, measure.length)
  return Array.from(height, (h, index) => ({
    i: index % side,
    j: Math.floor(index / side),
    h,
    v: measure[index],
    valid: true,
  }))
}
// A controlled non-image field, in metres and fractional moisture. The two grids share cell centres.
function terrain(side) {
  const area = engine.analysisRegion(0, 0, 10)
  const bed = engine.sampleTerrainGrid((x) => x + 5, area, side)
  const moisture = engine.sampleTerrainGrid((x) => (5 - x) / 10, area, side)
  return pair(side, bed.heights, moisture.heights)
}
const ground = terrain(10)
near(check('terrain10', ground, 10).delta, -0.8, 1e-7)
near(check('terrain20', terrain(20), 20).delta, -0.8, 1e-7)
near(check('west', ground, 10, 5).delta, -0.4, 1e-7)
const masked = ground.map((r) => ({ ...r, valid: r.j !== 9 || r.i >= 5 }))
const mask = check('ties', masked, 10)
assert.equal(mask.lowN, 27)
assert.equal(mask.highN, 20)
assert.equal(
  check(
    'flat',
    ground.map((r) => ({ ...r, h: 0 })),
    10,
  ),
  null,
)
assert.equal(check('empty', ground, 10, 0), null)
assert.equal(check('small', ground.slice(0, 4), 10), null)

// Only the adapter reads the pinned PH04 data. No grids, outputs or caches are written.
const root = process.env.PH04 || '.worktrees/procedural-material-03/artifacts/catalog/04'
const id = 'concrete_debris'
const { set, evidence, alpha } = reference.readReference(
  root,
  audit.rows.find((r) => r.asset_id === id),
)
const record = reference.lines('source.jsonl').find((r) => r.id === id)
for (const k of ['pins', 'revision', 'binding', 'extentM', 'colorKey'])
  assert.deepEqual(evidence[k], record[k])
for (const k of [evidence.colorKey, 'Rough', 'nor_gl', 'heightPng']) {
  const f = k === 'heightPng' ? 'height.png' : k + '.jpg'
  assert.equal(reference.hash(readFileSync(join(root, 'reference', id, f))), record.pins[k][0])
}
assert.ok(evidence.physical && (!alpha || alpha.every((v) => v === 1)))
assert.deepEqual([set.width, set.height], [128, 128])
const paired = pair(128, set.heightM, set.roughness)
const ref = check('reference', paired, 128)
near(ref.delta, -0.004961, 1e-6)
check('leftHalf', paired, 128, 64)
const displaced = paired.map((r, i) => ({ ...r, v: paired[i ^ 64].v }))
const shifted = check('shift64', displaced, 128)
near(shifted.delta, 0.00095, 1e-6)
assert.deepEqual([ref.lo, ref.hi], [shifted.lo, shifted.hi])
const graph = material.createMaterialGraph({
  ...catalog.catalogHost,
  source: catalog.openCatalogEntry(id),
})
const base = graph.read()
const edit = read(
  graph.propose(
    [
      { op: 'inline', as: 'material' },
      { op: 'connect', as: 'pores', input: 'amount', from: { ref: 'pigmentGrain', port: 'value' } },
    ],
    base.digest,
  ),
)
assert.equal(graph.read().digest, base.digest)
function generated(state) {
  assert.ok(
    state.valid && state.plan.steps.every((step) => !step.reads.length && step.op !== 'imageMask'),
  )
  const { extentM } = state.catalog
  assert.deepEqual(extentM, set.extentM)
  const view = observations.tileValues(
    material.bakeMaterial(state.plan.surface, { width: 128, height: 128, extentM }),
    extentM,
  )
  assert.ok(view.alpha.every((x) => x === 1))
  return view.set
}
const a = generated(base),
  b = generated(edit)
assert.deepEqual(a.roughness, b.roughness)
const candidate = check('candidate', pair(128, a.heightM, a.roughness), 128)
check('edited', pair(128, b.heightM, b.roughness), 128)
for (const [name, s] of [
  ['Yref', set],
  ['Ybase', a],
  ['Yedit', b],
])
  check(name, pair(128, s.heightM, observations.colorBand(s)), 128)
assert.ok(
  results.Yref.tails.delta > results.Yedit.tails.delta &&
    results.Yedit.tails.delta > results.Ybase.tails.delta,
)

// Only two saved scalar values are visible to the second stage. No field is bound to its plans.
const before = extractions
const schema = { reference: z.number(), candidate: z.number() }
const metric = operation.inputs(schema)
const d = operation.math.subtract(metric.candidate, metric.reference)
const distance = operation.math.absolute(d)
const snapshot = copy({ reference: ref.delta, candidate: candidate.delta })
function compare(expr) {
  const saved = copy(read(operation.compile(expr, { inputs: schema })).document)
  return read(
    operation.execute(read(operation.compile(saved, { inputs: schema })), { inputs: snapshot }),
  )
}
const comparison = {
  signed: compare(d),
  distance: compare(distance),
  excess: compare(operation.math.maximum(operation.math.subtract(distance, 0.001), 0)),
}
near(comparison.signed, candidate.delta - ref.delta)
near(comparison.distance, Math.abs(comparison.signed))
near(comparison.excess, comparison.distance - 0.001)
assert.equal(extractions, before)
// Two individually valid pins do not prove a joint commit. Use synthetic scalars only.
const grant = observation.authorize({
  id: 'survey',
  scope: 'trial',
  generation: 1,
  fields: ['h', 'v'],
  span: [0, 10],
})
function pin(revision, key) {
  return read(
    observation.pin(
      {
        source: 'live',
        scope: 'trial',
        generation: 1,
        revision,
        at: 4,
        committedThrough: 4,
        fields: [key],
        values: { h: 2, v: 0.6 },
      },
      grant,
    ),
  )
}
const h = pin(5, 'h'),
  v = pin(6, 'v')
const pairs = {
  valid: [observation.valid(h), observation.valid(v)],
  revisions: [h.revision, v.revision],
}
assert.deepEqual(pairs, { valid: [true, true], revisions: [5, 6] })
assert.equal(observation.valid(copy(h)), false)
grant.revoke()
const revoked = [observation.valid(h), observation.valid(v)]
assert.deepEqual(revoked, [false, false])
h.release()
v.release()
const offer = { provides: ['height'], conditions: { unit: 'm' } }
const match = observation.match({ requires: ['height'], conditions: { unit: 'kg' } }, offer)
assert.equal(match.reasons[0].kind, 'condition')
assert.equal(observation.match({ requires: ['height'] }, offer).ok, true)
assert.equal(observation.atLeast([0.6, 0.8], 0.7), null)
console.log(
  JSON.stringify(
    {
      profileBytes: Buffer.byteLength(document),
      extractions,
      results,
      comparison,
      additionalExtractions: extractions - before,
      pairs,
      revoked,
    },
    null,
    2,
  ),
)
