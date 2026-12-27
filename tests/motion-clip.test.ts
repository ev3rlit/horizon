import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clip } from '@everlight/motion'
import { curve } from 'everlight-engine/curves'
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-12, JSON.stringify([x, y]))
test('P | decoded units, joint error, protected foot contact and malformed streams', () => {
  const hip = curve.keyframes(
    [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.625 },
      { x: 1, y: 1 },
    ],
    's',
    'rad',
  )
  const foot = curve.keyframes(
    [
      { x: 0, y: 1 },
      { x: 0.5, y: 0, locked: true },
      { x: 1, y: 1 },
    ],
    's',
    'm',
  )
  const source = clip.define(1, { hip, foot }, [{ id: 'down', at: 0 }])
  const result = clip.compress('linear-f32', 0.125, source)
  assert.equal(result.loss.maximum, 0.125)
  assert.deepEqual(result.loss.channels.hip, { unit: 'rad', maximum: 0.125, at: 0.5, contact: 0 })
  assert.equal(result.loss.channels.foot.maximum, 0)
  const recovered = clip.decompress(result.blob)
  assert.equal(recovered.channels.foot.keys[1].locked, true)
  assert.deepEqual(recovered.markers, source.markers)
  assert.deepEqual(clip.sample(recovered, 0.5), { hip: 0.5, foot: 0 })
  const broken = result.blob.slice(0, -1)
  assert.throws(() => clip.decompress(broken), /motion.codec/)
  const payload = JSON.parse(new TextDecoder().decode(result.blob))
  payload[3].push(payload[3][0])
  assert.throws(() => clip.decompress(new TextEncoder().encode(JSON.stringify(payload))), /motion.codec/)
  const precise = clip.define(1, { toe: curve.constant(0.1) })
  assert.throws(() => clip.compress('linear-f32', 0, precise), /compressionLoss/)
  assert.throws(
    () => clip.compress('linear-f32', 1, clip.define(1, precise.channels, [{ id: 'down', at: 0 }])),
    /contactLoss/,
  )
  assert.equal(clip.compress(precise, 0).loss.maximum, 0)
})
test('P | analytic bake loss detects extrema between samples and left limits of discontinuities', () => {
  const c = clip.define(1, {
    smooth: curve.bezier(0, 0, 1, 1),
    step: curve.step([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]),
  })
  const b = clip.bake(c, [0, 1], 'walk-4')
  near(b.loss.channels.smooth.maximum, Math.sqrt(3) / 18)
  near(Math.abs(b.loss.channels.smooth.at - 0.5), Math.sqrt(3) / 6)
  near(b.loss.channels.step.maximum, 1)
  assert.deepEqual(b.sampledAt, [0, 1])
  assert.throws(() => clip.bake(c, [], NaN), /revision/)
  const padded = clip.define(2, {
    x: curve.hermite([
      { x: 0.5, y: 1, inSlope: 3 },
      { x: 1.5, y: 0, outSlope: 2 },
    ]),
  })
  assert.deepEqual(clip.sample(clip.trim(padded, 0, 2), 0.25), { x: 1 })
  assert.deepEqual(clip.sample(clip.trim(padded, 0, 2), 1.75), { x: 0 })
})
test('J | nonuniform quadratic spline retains the independent slopes of an interior double knot', () => {
  const spline = curve.bspline([0, 0, 1, 1, 2], [0, 0, 0, 0.25, 0.25, 1, 1, 1], 2)
  near(curve.sample(spline, 0.125), 0.25)
  near(spline.keys[1].inSlope!, 8)
  near(spline.keys[1].outSlope!, 0)
  near(curve.sample(spline, 0.625), 1.25)
  assert.throws(() => curve.bspline([0, 0, 1, 1], [0, 0, 0.5, 0.5, 1, 1], 1))
})
