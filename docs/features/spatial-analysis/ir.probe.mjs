// Run at the repository root with node --import tsx docs/features/spatial-analysis/ir.probe.mjs
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as composition from 'everlight-engine/composition'
import * as field from 'everlight-engine/field'
import * as modeling from 'everlight-engine/modeling'
import * as metrics from 'everlight-engine/metrics'
import * as operation from 'everlight-engine/operation'
import * as query from 'everlight-engine/query'

function value(result) {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}
const roundTrip = (data) => JSON.parse(JSON.stringify(data))
function compile(expression, inputs = {}, optimize = {}) {
  return value(operation.compile(expression, { inputs, optimize }))
}
function execute(plan, inputs = {}) {
  return value(operation.execute(plan, { inputs }))
}

// Uniform cells in a 4 m square. The field representation records point locations, not cell footprints.
const ground = field.space('Ground', 'm')
const axis = field.axis(0.5, 3.5, 4)
const lattice = field.lattice(ground, axis, axis)
const stripe = Array.from({ length: 16 }, (_, i) => i % 2)
const elevation = field.scalarField(lattice, 'm', stripe)
const heights = operation.field('heightM')
const moisture = operation.field('moisture')
const above = operation.compare.above(heights, 0.5)
const index = operation.collection.range(0, 4)

function pairedSamples(wetness) {
  return operation.collection.flatMap(index, (row) =>
    operation.collection.map(index, (col) => {
      const x = operation.math.add(col, 0.5)
      const z = operation.math.add(row, 0.5)
      const at = { space: ground, x, z }
      return operation.fields({
        x,
        z,
        heightM: field.sampleField(elevation, at),
        moisture: field.sampleField(wetness, at),
      })
    }),
  )
}

function blocks(source, widthM) {
  const block = (key) => operation.math.floor(operation.math.divide(operation.field(key), widthM))
  const means = operation.collection.groupBy(
    source,
    { x: block('x'), z: block('z') },
    {
      mean: (group) => operation.collection.avg(group, heights),
    },
  )
  return operation.fields({
    count: operation.collection.count(means),
    minM: operation.collection.min(means, operation.field('mean')),
    maxM: operation.collection.max(means, operation.field('mean')),
  })
}

const summarize = roundTrip(
  operation.lambda(['samples'], ({ samples: source }) => {
    const northWest = operation.collection.filter(
      source,
      operation.logic.and(
        operation.compare.below(operation.field('x'), 2),
        operation.compare.below(operation.field('z'), 2),
      ),
    )
    const high = operation.collection.filter(source, above)
    const meanH = operation.collection.avg(source, heights)
    const meanW = operation.collection.avg(source, moisture)
    return operation.fields({
      count: operation.collection.count(source),
      heightM: meanH,
      moisture: meanW,
      wetAbove: operation.collection.avg(high, moisture),
      covarianceM: operation.math.subtract(
        operation.collection.avg(source, operation.math.multiply(heights, moisture)),
        operation.math.multiply(meanH, meanW),
      ),
      nw: operation.collection.count(northWest),
      one: blocks(source, 1),
      two: blocks(source, 2),
      four: blocks(source, 4),
    })
  }),
)

function descriptor(wetness, name) {
  const samples = pairedSamples(field.scalarField(lattice, 'ratio', wetness))
  return operation.fields({
    schema: 'descriptor-demo',
    version: 1,
    source: name,
    profile: 'pair-v1',
    provenance: 'analytic-4x4',
    context: operation.fields({
      widthM: 4,
      spacingM: 1,
      areaM2: 16,
      axes: 'XZ',
      sampling: 'centre',
      boundary: 'reject',
    }),
    features: operation.invoke(summarize, samples),
  })
}

// Separate evaluation plans take previously serialized descriptors as their only data.
const referencePlan = compile(descriptor(stripe, 'paired'))
const reference = execute(referencePlan)
const candidate = execute(
  compile(
    descriptor(
      stripe.map((x) => 1 - x),
      'inverse',
    ),
  ),
)
const stats = {
  count: 16,
  heightM: 0.5,
  moisture: 0.5,
  wetAbove: 1,
  covarianceM: 0.25,
  nw: 4,
  one: { count: 16, minM: 0, maxM: 1 },
  two: { count: 4, minM: 0.5, maxM: 0.5 },
  four: { count: 1, minM: 0.5, maxM: 0.5 },
}
assert.deepEqual(reference.features, stats)
assert.deepEqual(candidate.features, { ...stats, wetAbove: 0, covarianceM: -0.25 })
assert.deepEqual(roundTrip(reference), reference)
assert.deepEqual(execute(compile(roundTrip(referencePlan.document))), reference)
const record = z.object({
  schema: z.literal('descriptor-demo'),
  version: z.literal(1),
  profile: z.literal('pair-v1'),
  context: z.object({
    widthM: z.literal(4),
    spacingM: z.literal(1),
    axes: z.literal('XZ'),
    sampling: z.literal('centre'),
    boundary: z.literal('reject'),
  }),
  features: z.object({
    heightM: z.number(),
    moisture: z.number(),
    wetAbove: z.number(),
    covarianceM: z.number(),
  }),
})
const pair = { a: record, b: record }
const { a, b } = operation.inputs(pair)
const get = (input, name) => operation.lookup(operation.lookup(input, 'features'), name)
const fingerprint = roundTrip(
  operation.lambda(['data'], ({ data }) =>
    operation.fields({
      heightFraction: operation.math.divide(get(data, 'heightM'), 1),
      moistureFraction: get(data, 'moisture'),
    }),
  ),
)
const delta = (name) => operation.math.subtract(get(b, name), get(a, name))
const compare = compile(
  operation.fields({
    left: operation.invoke(fingerprint, a),
    right: operation.invoke(fingerprint, b),
    covarianceDeltaM: delta('covarianceM'),
    wetError: operation.math.absolute(delta('wetAbove')),
  }),
  pair,
)
const differences = execute(compare, { a: roundTrip(reference), b: roundTrip(candidate) })
assert.deepEqual(differences.left, { heightFraction: 0.5, moistureFraction: 0.5 })
assert.deepEqual(differences.left, differences.right)
assert.equal(differences.covarianceDeltaM, -0.5)
assert.equal(differences.wetError, 1)
const wet = get(b, 'wetAbove')
const target = compile(
  operation.math.subtract(wet, operation.math.clampTo(wet, { min: 0.75, max: 1 })),
  { b: record },
)
const residuals = [reference, candidate].map((data) => execute(target, { b: roundTrip(data) }))
assert.deepEqual(residuals, [0, -0.75])
const mismatch = roundTrip(candidate)
mismatch.context.widthM = 8
const rejected = operation.execute(target, { inputs: { b: mismatch } })
console.log({
  rejected: rejected.error?.code,
  ok: rejected.ok,
  features: reference.features,
  differences,
  residuals,
})
assert.equal(rejected.ok, false)
assert.equal(rejected.error.code, 'schema.invalid')

// Count work using the engine's own cumulative counters, without timing or cache assumptions.
function scans(share) {
  const plan = compile(descriptor(stripe, 'paired'), {}, { share })
  const session = value(plan.open({}))
  try {
    const first = session.statistics()
    assert.deepEqual(session.read(), reference)
    assert.deepEqual(session.read(), reference)
    assert.deepEqual(session.statistics(), first)
    value(session.refresh())
    const refresh = session.statistics()
    assert.deepEqual(session.read(), reference)
    assert.equal(refresh.scanned, first.scanned * 2)
    return { first, refresh, shared: Object.keys(plan.explain().optimizations.shared).length }
  } finally {
    session.dispose()
  }
}
const off = scans(false),
  on = scans(true)
assert.equal(off.shared, 0)
assert.ok(on.shared > 0 && on.first.scanned < off.first.scanned)
console.log({ off, on })
// Coordinate space is checked statically. These scalar samples return plain numbers.
const sample = (unit, space) =>
  field.sampleField(field.scalarField(lattice, unit, stripe), { space, x: 1.5, z: 1.5 })
const badSpace = operation.compile(sample('m', field.space('Unknown', 'm')))
assert.equal(badSpace.ok, false)
assert.equal(badSpace.error.code, 'field.space')
const numbers = ['m', 'kg'].map((unit) => execute(compile(sample(unit, ground))))
assert.deepEqual(numbers, [1, 1])
const point = { space: ground, x: 1.5, z: 1.5 }
assert.deepEqual(value(field.compileField(elevation).read(point)), {
  kind: 'quantity',
  unit: 'm',
  value: 1,
})
const outside = operation.execute(compile(field.sampleField(elevation, { ...point, x: 0 })), {})
assert.equal(outside.ok, false)
assert.equal(outside.error.code, 'field.outside')
const large = field.scalarField(
  field.lattice(ground, field.axis(0, 256, 257), field.axis(0, 255, 256)),
  'm',
  Array(257 * 256).fill(1),
)
assert.throws(() => field.compileField(large), /65536/)
console.log({ numbers, badSpace: badSpace.error.code, outside: outside.error.code })

// The same serialized rectangle predicate and count serve vegetation sites and gameplay.
const quadrant = roundTrip(
  operation.lambda(['sites'], ({ sites }) =>
    operation.collection.count(
      operation.collection.filter(
        sites,
        operation.logic.and(
          operation.compare.atLeast(operation.field('x'), 0),
          operation.compare.below(operation.field('x'), 2),
          operation.compare.atLeast(operation.field('z'), -2),
          operation.compare.below(operation.field('z'), 0),
        ),
      ),
    ),
  ),
)
const forest = modeling.jitteredGrid(operation.fields({ minX: -2, minZ: -2, maxX: 2, maxZ: 2 }), {
  spacing: 1,
  seed: 73,
})
const sites = execute(
  compile(
    operation.fields({
      all: operation.collection.count(forest),
      quadrant: operation.invoke(quadrant, forest),
    }),
  ),
)
assert.deepEqual(sites, { all: 16, quadrant: 4 })

const address = { program: 'Survey', subject: 'Observer' }
const survey = metrics.measurementProcessor('Survey')
function actor(name, x, z) {
  return composition.entity(
    name,
    composition.component('XM', x),
    composition.component('ZM', z),
    composition.when(
      composition.targeted(composition.event('moveX')),
      composition.set('XM', composition.payload()),
    ),
  )
}
const actors = query.rows('Actors', { x: 'XM', z: 'ZM' })
const visible = operation.invoke(quadrant, actors)
const standalone = operation.compile(visible)
assert.equal(standalone.ok, false)
assert.equal(standalone.error.code, 'operation.failed')
assert.match(standalone.error.message, /queryRows/)
const world = composition.game(
  composition.entity('Observer', composition.component('Enabled', 1)),
  actor('West', -1, -1),
  actor('East', 1, -1),
  actor('South', 1, 1),
  actor('Border', 0, 0),
  query.select('Actors', ['XM', 'ZM']),
  metrics.define('inside', visible, address),
)
const simulation = composition.compileGame(roundTrip(world), { processors: [survey] }).create()
try {
  const reader = simulation.processor(survey)
  const before = reader.read('inside')
  const grant = metrics.authorizeMeasurements(reader, ['inside'], [0, 1000000])
  const previous = grant.pin()
  simulation.send('moveX', 1.5, 'West')
  assert.deepEqual([before, reader.read('inside')], [1, 2])
  assert.deepEqual([previous.values.inside, grant.pin().values.inside], [1, 2])
  grant.revoke()
  assert.equal(previous.valid(), false)
  console.log({ sites, actors: [before, reader.read('inside')], standalone: standalone.error.message })
} finally {
  simulation.dispose()
}

// Track a one-dimensional strip and compare a per-tile reduction with an ordered neighbor fold.
const rowSchema = z.strictObject({ id: z.number(), tile: z.number(), heightM: z.number() })
const rowInputs = { cells: z.array(rowSchema) }
const data = Array.from({ length: 8 }, (_, id) => ({ id, tile: Math.floor(id / 2), heightM: id % 2 }))
const { cells } = operation.inputs(rowInputs)
const tilePlan = compile(
  operation.collection.groupBy(
    cells,
    { tile: operation.field('tile') },
    { mean: (group) => operation.collection.avg(group, heights) },
  ),
  rowInputs,
)
const tvPlan = compile(
  operation.collection.reduce(cells, operation.fields({ last: 0, total: 0 }), (state, row) => {
    const h = operation.lookup(row, 'heightM')
    return operation.fields({
      last: h,
      total: operation.math.add(
        operation.lookup(state, 'total'),
        operation.math.absolute(operation.math.subtract(h, operation.lookup(state, 'last'))),
      ),
    })
  }),
  rowInputs,
)
const table = composition.rows.track(data)
const byTile = value(tilePlan.open({ inputs: { cells: table } }))
const variation = value(tvPlan.open({ inputs: { cells: table } }))

const other = composition.rows.track(data)
try {
  assert.equal(byTile.mode.kind, 'incremental')
  assert.equal(variation.mode.kind, 'full')
  assert.match(variation.mode.reason, /ordered snapshot/)
  const before = [byTile.statistics().scanned, variation.statistics().scanned]
  assert.deepEqual(before, [8, 8])
  assert.deepEqual(
    byTile.read().map((row) => row.mean),
    [0.5, 0.5, 0.5, 0.5],
  )
  assert.equal(variation.read().total, 7)
  table.commit([{ id: 2, patch: { heightM: 3 } }])
  const after = [byTile.statistics().scanned, variation.statistics().scanned]
  assert.deepEqual(after, [9, 16])
  const updated = data.map((row) => (row.id === 2 ? { ...row, heightM: 3 } : row))
  assert.deepEqual(
    byTile.read().map((row) => row.mean),
    [0.5, 2, 0.5, 0.5],
  )
  assert.equal(variation.read().total, 9)
  assert.deepEqual(byTile.read(), execute(tilePlan, { cells: updated }))
  assert.deepEqual(variation.read(), execute(tvPlan, { cells: updated }))
  assert.throws(() => table.commit([{ id: 0, patch: { heightM: 'bad' } }]), /heightM/)
  assert.equal(table.revision, 1)
  assert.deepEqual(byTile.read(), execute(tilePlan, { cells: updated }))
  assert.deepEqual(variation.read(), execute(tvPlan, { cells: updated }))
  const twoInputs = { ...rowInputs, extra: z.array(rowSchema) }
  const { extra } = operation.inputs(twoInputs)
  const dual = compile(
    operation.fields({ a: operation.collection.count(cells), b: operation.collection.count(extra) }),
    twoInputs,
  ).open({ inputs: { cells: table, extra: other } })
  assert.equal(dual.ok, false)
  assert.equal(dual.error.code, 'operation.source')
  console.log({ before, after, modes: [byTile.mode, variation.mode], sources: dual.error.message })
} finally {
  byTile.dispose()
  variation.dispose()
  table.dispose()
  other.dispose()
}

// Selecting a member of an assembled object does not prune its siblings.
const flag = { enabled: z.boolean() }
const { enabled } = operation.inputs(flag)
const acrossEdge = field.sampleField(elevation, { ...point, x: 0 })
const branch = compile(operation.logic.choose(enabled, acrossEdge, 0), flag)
const selected = compile(operation.lookup(operation.fields({ wanted: 1, other: acrossEdge }), 'wanted'))
assert.equal(execute(branch, { enabled: false }), 0)
const active = operation.execute(branch, { inputs: { enabled: true } })
const eager = operation.execute(selected, {})
assert.equal(active.ok, false)
assert.equal(active.error.code, 'field.outside')
assert.equal(eager.ok, false)
assert.equal(eager.error.code, 'field.outside')
assert.equal(eager.error.path.at(-1), 'other')
console.log({ enabled: active.error.code, projected: eager.error.path })
