// Run at the repository root with node --import tsx docs/features/spatial-analysis/probe.mjs
// Two public samplers, one saved reduction. No texture assets, world or renderer device.
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as everlight from 'everlight-engine'
import { field } from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as operation from 'everlight-engine/operation'
import * as material from '@everlight/rendering/material'

function unwrap(result) {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

// The adapters agree on metres, planar area, north at negative Z and the same height datum.
const inputs = {
  samples: z.array(
    z.strictObject({
      zM: z.number(),
      heightM: z.number(),
      areaM2: z.number().nonnegative(),
      valid: z.boolean(),
    }),
  ),
}
const accepted = operation.collection.filter(
  operation.inputs(inputs).samples,
  operation.logic.and(
    operation.compare.equals(operation.field('valid'), true),
    operation.compare.above(operation.field('areaM2'), 0),
  ),
)
const area = operation.field('areaM2')
const height = operation.field('heightM')

function summarize(rows) {
  const weight = operation.collection.sum(rows, area)
  const total = operation.collection.sum(rows, operation.math.multiply(height, area))
  const upper = operation.collection.filter(rows, operation.compare.above(height, 0.5))
  const normalize = (value) =>
    operation.logic.choose(
      operation.compare.above(weight, 0),
      operation.math.divide(value, weight),
      null,
    )
  return operation.fields({
    count: operation.collection.count(rows),
    areaM2: weight,
    meanM: normalize(total),
    fractionAboveHalfMetre: normalize(operation.collection.sum(upper, area)),
  })
}

const profile = operation.fields({
  all: summarize(accepted),
  north: summarize(
    operation.collection.filter(accepted, operation.compare.below(operation.field('zM'), 0)),
  ),
  south: summarize(
    operation.collection.filter(accepted, operation.compare.atLeast(operation.field('zM'), 0)),
  ),
})
const compiled = unwrap(operation.compile(profile, { inputs }))
const saved = JSON.stringify(compiled.document)
const plan = unwrap(operation.compile(JSON.parse(saved), { inputs }))
function observe(samples) {
  return unwrap(operation.execute(plan, { inputs: { samples } }))
}

function texture(side, flip) {
  // The first row of the vertical XY coupon has positive Y. Map Z = -Y.
  const y = material.field.coordinate('y', material.point.world())
  const relief = material.field.add(0.5, material.field.multiply(flip ? 0.25 : -0.25, y))
  const surface = material.surface.of({ relief, depth: 1 })
  const grid = { width: side, height: side, extentM: [2, 2] }
  return material.materialSamples(material.bakeMaterial(surface, grid), grid.extentM).heightM
}

function rows(heights, side, spacing) {
  return Array.from(heights, (heightM, i) => ({
    zM: (Math.floor(i / side) + 0.5 - side / 2) * spacing,
    areaM2: spacing ** 2,
    heightM,
    valid: true,
  }))
}

// Query already measured means against an explicit target. The target uses no reference array.
const targetInputs = { meanM: z.number().nullable() }
const { meanM } = operation.inputs(targetInputs)
const violation = operation.logic.choose(
  operation.compare.equals(meanM, null),
  null,
  operation.math.subtract(meanM, operation.math.clampTo(meanM, { min: 0.25, max: 0.5 })),
)
const target = unwrap(operation.compile(violation, { inputs: targetInputs }))
function outsideRangeM(value) {
  return unwrap(operation.execute(target, { inputs: { meanM: value } }))
}

const heightAt = (_x, z) => 0.5 + z / 4
const region = everlight.analysisRegion(0, 0, 2)
const expectedAngle = (g) => (Math.atan(g) * 180) / Math.PI
for (const side of [4, 8, 16, 32]) {
  const terrain = everlight.sampleTerrainGrid(heightAt, region, side)
  const reference = observe(rows(terrain.heights, side, terrain.spacing))
  const aligned = texture(side, false)
  assert.deepEqual(aligned, terrain.heights)
  assert.deepEqual(observe(rows(aligned, side, 2 / side)), reference)
  assert.deepEqual(reference.all, {
    count: side ** 2,
    areaM2: 4,
    meanM: 0.5,
    fractionAboveHalfMetre: 0.5,
  })
  assert.equal(reference.north.meanM, 0.375)
  assert.equal(reference.south.meanM, 0.625)

  const reversed = texture(side, true)
  const reflected = observe(rows(reversed, side, 2 / side))
  assert.deepEqual(reflected.all, reference.all)
  assert.deepEqual(reflected.north, reference.south)
  assert.deepEqual(reflected.south, reference.north)
  assert.equal(outsideRangeM(reference.north.meanM), 0)
  assert.equal(outsideRangeM(reflected.north.meanM), 0.125)
  const slopes = everlight.analyzeTerrain(terrain, 0)
  const mirrored = everlight.analyzeTerrain({ ...terrain, heights: reversed }, 0)
  const wider = everlight.analyzeTerrain({ ...terrain, spacing: 2 * terrain.spacing }, 0)
  assert.ok(slopes.aspect.every((v) => v === 0) && mirrored.aspect.every((v) => v === 180))
  assert.deepEqual(slopes.slope, mirrored.slope)
  assert.ok(slopes.slope.every((v) => Math.abs(v - expectedAngle(0.25)) < 1e-5))
  assert.ok(wider.slope.every((v) => Math.abs(v - expectedAngle(0.125)) < 1e-5))
  console.log({
    side,
    mean: reference.all.meanM,
    north: reference.north.meanM,
    flippedNorth: reflected.north.meanM,
    slope: slopes.slope[0],
    wideSlope: wider.slope[0],
  })
}

// Independent trilinear volume with the same gradient at a different sample spacing.
const volume = field.scalar({
  space: 'local',
  unit: 'm',
  origin: [-1, -1, -1],
  size: [2, 2, 2],
  step: [2, 2, 2],
  values: Array.from({ length: 8 }, (_, i) => heightAt(0, i < 4 ? -1 : 1)),
})
assert.deepEqual(field.gradient(volume, [0, 0, 0]), [0, 0, 0.25])

const weighted = observe([
  { zM: 1, areaM2: 1, heightM: 0.25, valid: true },
  { zM: 1, areaM2: 3, heightM: 0.75, valid: true },
  { zM: -1, areaM2: 100, heightM: 99, valid: false },
  { zM: -1, areaM2: 0, heightM: 42, valid: true },
])
assert.deepEqual(weighted.all, { count: 2, areaM2: 4, meanM: 0.625, fractionAboveHalfMetre: 0.75 })
assert.deepEqual(weighted.north, { count: 0, areaM2: 0, meanM: null, fractionAboveHalfMetre: null })
assert.deepEqual(observe([]).all, weighted.north)
assert.equal(outsideRangeM(weighted.north.meanM), null)
assert.equal(outsideRangeM(0.125), -0.125)
assert.equal(
  operation.execute(plan, { inputs: { samples: [{ zM: 1, areaM2: -1, heightM: 2, valid: true }] } }).ok,
  false,
)
console.log({
  gradient: field.gradient(volume, [0, 0, 0]),
  weighted: weighted.all,
  empty: weighted.north,
})

// These metadata keys belong to the example. match checks declared evidence, not the pixels.
const demand = {
  requires: ['height.m'],
  conditions: { 'frame.north': '-Z', 'sample.location': 'cell-centre' },
  max: { 'height.maxErrorM': 0.001 },
}
const offer = {
  provides: ['height.m'],
  conditions: demand.conditions,
  bounds: { 'height.maxErrorM': { value: 0.0005, proof: 'bound' } },
}
assert.equal(observation.match(demand, offer).ok, true)
const mismatch = observation.match(demand, {
  ...offer,
  conditions: { ...offer.conditions, 'frame.north': '+Z' },
  bounds: { 'height.maxErrorM': { value: 0.0005, proof: 'estimate' } },
})
assert.deepEqual(
  mismatch.reasons.map((r) => r.kind),
  ['condition', 'estimate'],
)
assert.equal(observation.atLeast([0.6, 0.8], 0.7), null)
assert.equal(observation.atLeast([0.7, 0.8], 0.7), true)
assert.equal(observation.atLeast([0.4, 0.6], 0.7), false)
