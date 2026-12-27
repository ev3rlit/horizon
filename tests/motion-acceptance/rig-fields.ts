import assert from 'node:assert/strict'
import { transform, frame } from 'everlight-engine/spatial'
import { field } from 'everlight-engine/field'
import { curve } from 'everlight-engine/curves'
import { waveform } from 'everlight-engine/signals'
import { x, y, z, zero, bad, ones, near, vector } from './rig-data.js'
import { check } from './check.js'

const grid = field.scalar({
  space: 'World',
  unit: 'm',
  origin: zero,
  step: ones,
  size: [2, 2, 2],
  values: [0, 1, 2, 3, -1, 0, 1, 2],
})
const center = [0.5, 0.5, 0.5] as const
const linear = field.scalar({ ...grid, values: [0, 1, 0, 1, 0, 1, 0, 1] })
const empty = field.constant(grid, 0)
const flat = field.vector(empty, empty, empty)
const flow = field.vector(linear, empty, empty)
const speed = field.constant({ ...grid, unit: 'm/s' }, 1),
  still = field.constant(speed, 0)
const wind = field.vector(speed, still, still)
const weight = field.constant({ ...grid, unit: 'ratio' }, 0.25)
const dated = field.scalar({ ...grid, sampledAt: 2, expiresAt: 3, clock: 'tick', revision: 'A' })
const tetra = {
  space: 'World',
  positions: [zero, x, y, z],
  corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
}
const space = { id: 'World', unit: 'm', basis: 'xyz', role: 'world', originRevision: 1 } as const
const move = frame.map(
  space,
  { ...space, id: 'Destination' },
  transform.compose(transform.translation(x), transform.scale([2, 1, 1])),
)
check(
  679,
  () => near(field.constant(grid, 2).values[0], 2),
  () => near(field.constant(grid, 0).values[7], 0),
  () => field.constant(grid, NaN),
)
check(
  680,
  () => near(field.scalar(grid).values[2], 2),
  () => assert.equal(field.scalar(grid).values.length, 8),
  () => field.scalar({ ...grid, step: zero }),
)
check(
  681,
  () => assert.equal(field.vector(grid, linear, empty)[1], linear),
  () => assert.equal(field.vector(empty, empty, empty).length, 3),
  () => field.vector(grid, empty, speed),
)
check(
  682,
  () => near(field.distance(x, y), Math.SQRT2),
  () => near(field.distance(x, x), 0),
  () => field.distance(x, bad),
)
check(
  683,
  () => {
    near(field.signedDistance(zero, zero, 1), -1)
    near(field.sample(field.signedDistance(tetra, 'negativeInside'), [0.1, 0.1, 0.1]), -0.1)
  },
  () => near(field.sample(field.signedDistance(tetra, 'positiveInside'), x), 0),
  () => field.signedDistance({ ...tetra, corners: tetra.corners.slice(3) }, 'negativeInside'),
)
check(
  684,
  () => vector(field.gradient(grid, center), [1, 2, -1]),
  () => vector(field.gradient(grid, ones), [1, 2, -1]),
  () => field.gradient(grid, [2, 0, 0]),
)
check(
  685,
  () => near(field.divergence(flow, center), 1),
  () => near(field.divergence(flat, zero), 0),
  () => field.divergence(flow, bad),
)
check(
  686,
  () => vector(field.curl(field.vector(empty, linear, empty), center), z),
  () => vector(field.curl(flat, zero), zero),
  () => field.curl(flow, bad),
)
check(
  687,
  () => assert.deepEqual(field.noise(grid, 32, 2, 1), field.noise(grid, 32, 2, 1)),
  () => near(field.noise(grid, 0, 1).values[0], 0),
  () => field.noise(grid, 32, 0),
)
check(
  688,
  () => vector(field.radial(ones, z), [1, 1, 0]),
  () => vector(field.radial(x, x), zero),
  () => field.radial(x, bad),
)
check(
  689,
  () => vector(field.directional([2, 0, 0], 1), x),
  () => vector(field.directional(y, 0), zero),
  () => field.directional(zero, 1),
)
check(
  690,
  () => vector(field.vortex(x, z), y),
  () => vector(field.vortex(z, z, 1), zero),
  () => field.vortex(x, zero),
)
check(
  691,
  () => near(field.falloff(1, 2), 0.5),
  () => near(field.falloff(1, 1), 0),
  () => field.falloff(1, 0),
)
check(
  692,
  () => near(field.sample(dated, center, 2.5), 1),
  () => near(field.sample(dated, ones, 3), 2),
  () => field.sample(dated, x, 3.1),
)
check(
  693,
  () => {
    vector(field.transform(grid, x, [2, 1, 1]).step, [2, 1, 1])
    near(field.sample(field.transform(move, grid), [2, 0.5, 0.5]), 1)
    vector(field.sample(field.transform(move, flow, 'vector'), [2, 0.5, 0.5]), x)
    vector(field.gradient(field.transform(move, grid), [2, 0.5, 0.5]), [0.5, 2, -1])
  },
  () => assert.deepEqual(field.transform(grid, zero, ones), grid),
  () => field.transform({ ...move, matrix: transform.scale(zero) }, grid),
)
check(
  694,
  () => near(field.warp(grid, zero, x), 1),
  () => near(field.warp(grid, zero, flat), 0),
  () => field.warp(grid, zero, wind),
)
check(
  695,
  () => near(field.mask(grid, weight).values[2], 0.5),
  () => near(field.mask(grid, field.constant(weight, 0)).values[2], 0),
  () => field.mask(grid, { ...weight, revision: 'other' }),
)
check(
  696,
  () => near(field.blend(empty, grid, 0.5).values[2], 1),
  () => assert.deepEqual(field.blend(empty, grid, 1), grid),
  () => field.blend(empty, grid, 1.01),
)
check(
  697,
  () => {
    const sample = field.advect(wind, linear, 0.25, 'clamp')
    near(sample.field.values[1], 0.75)
    assert.equal(sample.outside, 4)
    near(sample.integralChange, -0.125)
  },
  () => vector(field.advect(wind, x, 0), x),
  () => field.advect(flow, x, 1),
)
check(
  698,
  () => {
    const integral = field.integrate(grid)
    near(integral.value, 1)
    assert.equal(integral.cells, 1)
    assert.ok(integral.roundoffEstimate >= 0)
  },
  () => near(field.integrate(grid, { min: x, max: x }).value, 0),
  () => field.integrate(grid, { min: x, max: zero }),
)

const ramp = curve.linear({ x: 0, y: 0 }, { x: 1, y: 1 })
const prev = { input: 0, output: 0, at: 0 }
check(
  720,
  () => near(waveform.constant(3), 3),
  () => near(waveform.constant(0), 0),
  () => waveform.constant(NaN),
)
check(
  721,
  () => near(waveform.sine(1, 0.25), 1),
  () => near(waveform.sine(1, 1), 0),
  () => waveform.sine(NaN, 0),
)
check(
  722,
  () => near(waveform.cosine(1, 0.5), -1),
  () => near(waveform.cosine(0, 0), 1),
  () => waveform.cosine(1, Infinity),
)
check(
  723,
  () => near(waveform.triangle(1, 0.25), 0),
  () => near(waveform.triangle(1, 0.5), 1),
  () => waveform.triangle(1, NaN),
)
check(
  724,
  () => near(waveform.sawtooth(1, 0.75), 0.5),
  () => near(waveform.sawtooth(1, 1), -1),
  () => waveform.sawtooth(NaN, 1),
)
check(
  725,
  () => near(waveform.pulse(1, 0.25, 0.5), 1),
  () => near(waveform.pulse(1, 0.5, 0.5), 0),
  () => waveform.pulse(1, 0.5, -1),
)
check(
  726,
  () => near(waveform.noise(7, 13), waveform.noise(7, 13)),
  () => near(waveform.noise(0, 0), -1),
  () => waveform.noise(1, 1.5),
)
check(
  727,
  () => near(waveform.oscillator(0.2, 2, 0.25), 0.7),
  () => near(waveform.oscillator(0.5, 1, 0.5), 0),
  () => waveform.oscillator(0, 1, -1),
)
check(
  728,
  () => near(waveform.envelope(ramp, 0.5), 0.5),
  () => near(waveform.envelope(ramp, 2), 1),
  () => waveform.envelope(ramp, NaN),
)
check(
  729,
  () => near(waveform.phaseShift(0.2, 0.5), 0.7),
  () => near(waveform.phaseShift(0, -0.25), 0.75),
  () => waveform.phaseShift(NaN, 1),
)
check(
  730,
  () => near(waveform.frequency(4, 2), 2),
  () => near(waveform.frequency(0, 1), 0),
  () => waveform.frequency(1, 0),
)
check(
  731,
  () => near(waveform.amplitude(2, 0.25), 0.5),
  () => near(waveform.amplitude(1, 0), 0),
  () => waveform.amplitude(1, NaN),
)
check(
  732,
  () => near(waveform.modulate(2, 0.5, 0.5), 2.5),
  () => near(waveform.modulate(2, -1, 1), 0),
  () => waveform.modulate(1, NaN, 1),
)
check(
  733,
  () => near(waveform.sampleHold(ramp, 2, 0.75), 0.5),
  () => near(waveform.sampleHold(ramp, 2, 1), 1),
  () => waveform.sampleHold(ramp, 0, 1),
)
check(
  734,
  () => near(waveform.lowPass(prev, 1, 1, 1).output, 1 - Math.exp(-1)),
  () => near(waveform.lowPass(prev, 1, 0, 1).output, 0),
  () => waveform.lowPass(prev, 0, 1, 1),
)
check(
  735,
  () => near(waveform.highPass(prev, 1, 1, 1).output, Math.exp(-1)),
  () => near(waveform.highPass(prev, 1, 0, 1).output, 0),
  () => waveform.highPass(prev, 1, 1, 0),
)
check(
  736,
  () => near(waveform.smooth(prev, 1, 1, 1).output, 0.5),
  () => near(waveform.smooth(prev, 1, 0, 1).output, 0),
  () => waveform.smooth(prev, 1, 1, -1),
)
check(
  737,
  () => near(waveform.derivative(prev, 0.5, 2).output, 4),
  () => near(waveform.derivative(prev, 0.5, 0).output, 0),
  () => waveform.derivative(prev, 0, 1),
)
check(
  738,
  () => near(waveform.integrate(prev, 0.5, 2).output, 0.5),
  () => near(waveform.integrate({ input: 1, output: 2, at: 0 }, 1, -1).output, 2),
  () => waveform.integrate(prev, -1, 1),
)
check(
  739,
  () => near(waveform.resample(ramp, [0, 0.25, 1]).keys[1].y, 0.25),
  () => assert.equal(waveform.resample(ramp, [0]).keys.length, 1),
  () => waveform.resample(ramp, [1, 1]),
)
