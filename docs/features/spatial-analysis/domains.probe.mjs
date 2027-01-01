// One compiled reduction. Each adapter defines the measure, unit and missing data.
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as engine from 'everlight-engine'
import { field } from 'everlight-engine/field'
import { constraint } from 'everlight-engine/constraints'
import * as op from 'everlight-engine/operation'
import * as game from 'everlight-engine/composition'
import * as metrics from 'everlight-engine/metrics'
import * as query from 'everlight-engine/query'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
import { voxel, statistics } from '@everlight/rendering/representation'

function read(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const inputs = {
  observations: z.array(
    z.strictObject({ v: z.number(), w: z.number().nonnegative(), valid: z.boolean() }),
  ),
}
const { observations } = op.inputs(inputs)
const w = op.field('w')
const kept = op.collection.filter(
  observations,
  op.logic.and(op.compare.equals(op.field('valid'), true), op.compare.above(w, 0)),
)
const mass = op.collection.sum(kept, w)
const sum = op.collection.sum(kept, op.math.multiply(w, op.field('v')))
const profile = op.fields({
  count: op.collection.count(kept),
  mass,
  mean: op.logic.choose(op.compare.above(mass, 0), op.math.divide(sum, mass), null),
})
const document = JSON.stringify(read(op.compile(profile, { inputs })).document)
const plan = read(op.compile(JSON.parse(document), { inputs }))
const output = {}
function sample(v, w = 1, valid = true) {
  return { v, w, valid }
}
function check(name, unit, values, expected) {
  const result = read(op.execute(plan, { inputs: { observations: values } }))
  assert.equal(result.count, expected.count)
  assert.equal(result.mass, expected.mass)
  if (expected.mean === null) assert.equal(result.mean, null)
  else assert.ok(typeof result.mean === 'number' && Math.abs(result.mean - expected.mean) < 1e-12, name)
  output[name] = { unit, ...result }
}
const grid = { columns: 4, rows: 4, origin: [0, 0], spacing: 0.5 }
const ramp = features.createRaster(
  grid,
  Float32Array.from({ length: 16 }, (_, i) => ((i % 4) + 0.5) / 2),
)
const gradient = material.processRaster(ramp, [{ kind: 'gradient', axis: 'x' }], { edge: 'clamp' }).data
assert.deepEqual([...gradient.slice(0, 4)], [0.5, 1, 1, 0.5])
check(
  'image',
  'value/m',
  Array.from(gradient, (v) => sample(v, 0.25)),
  { count: 16, mass: 4, mean: 0.75 },
)
const terrain = engine.sampleTerrainGrid((x) => x + 1, engine.analysisRegion(0, 0, 2), 4)
assert.deepEqual(Array.from(ramp.data), Array.from(terrain.heights))
const slopes = engine.analyzeTerrain(terrain, 0).slope
check(
  'terrain',
  'deg',
  Array.from(slopes, (v) => sample(v, 0.25)),
  { count: 16, mass: 4, mean: 45 },
)
const surface = material.surface.of({ relief: material.field.add(0.25, 0.25), depth: 1 })
const tile = material.bakeMaterial(surface, { width: 4, height: 4, extentM: [2, 2] })
check(
  'material',
  'm',
  Array.from(material.materialSamples(tile, [2, 2]).heightM, (v) => sample(v, 0.25)),
  { count: 16, mass: 4, mean: 0.5 },
)
const dom = { basis: 'plot', direction: [0, -1, 0], measure: 'projected', band: '8m' }
const parcels = [
  ['w', 1, 1],
  ['e', 3, 0],
].map(([id, weight, coverage]) => statistics.estimate({ ...dom, id }, [{ weight, coverage }]))
const canopy = parcels.map((tile) => statistics.read(tile))
check(
  'vegetation',
  'projected fraction',
  canopy.map((x) => sample(x.coverage, x.mass)),
  { count: 2, mass: 4, mean: 0.25 },
)
assert.equal(output.vegetation.mean, statistics.read(statistics.combine('plot', parcels)).coverage)
const volumes = [1, 2].map((s) =>
  read(op.execute(read(op.compile(op.geometry.volume(op.geometry.box(s)))), {})),
)
check(
  'geometry',
  'm^3',
  volumes.map((v) => sample(v)),
  { count: 2, mass: 2, mean: 4.5 },
)
const b = voxel.block({
  origin: [0, 0, 0],
  size: [4, 1, 1],
  cellM: 0.5,
  states: [voxel.occupied, voxel.empty, voxel.unknown, voxel.unavailable],
})
const occ = voxel.occupancy(b)
assert.deepEqual([occ.occupied, occ.empty, occ.unknown, occ.unavailable], [1, 1, 1, 1])
check(
  'volume',
  'fraction on known support',
  Array.from(b.states, (i) => sample(Number(i === voxel.occupied), b.cellM ** 3, i <= voxel.occupied)),
  { count: 2, mass: 0.25, mean: 0.5 },
)
check('noSupport', 'fraction', [sample(1, 1, false), sample(1, 0)], { count: 0, mass: 0, mean: null })
const velocity = (f) =>
  field.scalar({
    space: 'Room',
    unit: 'm/s',
    origin: [0, 0, 0],
    size: [2, 2, 2],
    step: [1, 1, 1],
    values: Array.from({ length: 8 }, (_, i) => f(i % 2, (i >> 1) % 2, i >> 2)),
  })
const wind = field.vector(
  velocity((x, y) => -y),
  velocity((x) => x),
  velocity((x, y, z) => z),
)
const points = [
  [0.25, 0.5, 0.5],
  [0.75, 0.5, 0.5],
]
for (const p of points) assert.deepEqual(field.curl(wind, p), [0, 0, 2])
check(
  'fluid',
  '1/s',
  points.map((p) => sample(field.divergence(wind, p))),
  { count: 2, mass: 2, mean: 1 },
)
const { vfx } = engine
const fx = vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('spray', 8)))
const shot = read(fx.spawn(vfx.emission(vfx.space('Room', 'm'), [1, 2, 3], [0, 1, 2], 42)))
const buf = fx.createBuffer()
read(shot.readInto(buf, 0.15))
const y = Array.from({ length: 8 }, (_, i) => buf.positions[3 * i + 1])
check(
  'particle',
  'm',
  y.map((v) => sample(v)),
  { count: 8, mass: 8, mean: y.reduce((a, b) => a + b, 0) / 8 },
)
const layers = [
  { id: 'smoke', light: 1, transmission: 0.5 },
  { id: 'haze', light: 4, transmission: 0.25 },
]
const rays = [layers, layers.toReversed()].map((order) => statistics.over(order))
assert.deepEqual(
  rays.map((x) => x.light),
  [3, 4.25],
)
check(
  'radiance',
  'linear signal',
  rays.map((x) => sample(x.light)),
  { count: 2, mass: 2, mean: 3.625 },
)
const rule = constraint.limit('edge', 'distance', 0, 1, 'm')
const residuals = [-0.25, 1.25].map((distance) =>
  constraint.residual({ frames: {}, values: { distance } }, rule),
)
check(
  'physics',
  'm',
  residuals.map((r) => sample(r.components[0])),
  { count: 2, mass: 2, mean: 0 },
)
assert.ok(residuals.every((r) => !r.satisfied && r.raw === 0.25))
const observer = metrics.measurementProcessor('Survey')
const address = { program: 'Survey', subject: 'Observer' }
const entities = query.rows('Actors', { x: 'XM' })
const level = game.game(
  game.entity('Observer', game.component('Enabled', 1)),
  ...[-1, 1, 2].map((x, i) => game.entity('Actor' + i, game.component('XM', x))),
  query.select('Actors', ['XM']),
  ...['west', 'east'].map((key, i) =>
    metrics.define(
      key,
      op.collection.count(
        op.collection.filter(entities, (i ? op.compare.atLeast : op.compare.below)(op.field('x'), 0)),
      ),
      address,
    ),
  ),
)
const sim = game.compileGame(level, { processors: [observer] }).create()
try {
  const view = sim.processor(observer)
  check(
    'gameplay',
    'entities/m^2',
    ['west', 'east'].map((k) => sample(view.read(k) / 2, 2)),
    { count: 2, mass: 4, mean: 0.75 },
  )
} finally {
  sim.dispose()
}
console.log(JSON.stringify({ bytes: Buffer.byteLength(document), output }, null, 2))
