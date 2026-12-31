// Recover the wave position from both half-maximum crossings of the linked front.
// Test the actual compiled signal with a frozen input per observation, not a duplicated analytic phase.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { render } from '@everlight/rendering'
import { captureFrame, readPolicy, pathSamples } from '@everlight/rendering/offline'
import { linkFields } from '../../src/offline/material.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { read, digest, spp } from './metrics.mjs'
import { recompose } from './recompose.mjs'
const shots = read('shots'),
  criteria = read('criteria').geometry,
  expected = read('expected')
const { fps, count, periodSeconds } = shots.clip
const seek = [0, 72, 144, 184, 216, 287]
const forward = Array.from({ length: count }, (_, i) => i)
const selections = [forward, forward.toReversed(), seek]
const at = (x, y, z) => ({ x, y, z, width: 0.0005 })
function locate(fn, distance, width) {
  const value = fn(distance)
  if (!value) return null
  function search(sign) {
    let lo = 0,
      hi = width
    assert(
      fn(distance + sign * hi) < value / 2,
      JSON.stringify({ distance, width, value, sign, other: fn(distance + sign * hi) }),
    )
    for (let i = 0; i < 38; i++) {
      const mid = (lo + hi) * 0.5
      if (fn(distance + sign * mid) < value / 2) hi = mid
      else lo = mid
    }
    return (sign * (lo + hi)) / 2
  }
  return distance + (search(1) + search(-1)) * 0.5
}
function measure(frame, index, extent) {
  const {
    scene: { world, document },
  } = captureFrame(frame)
  let previous, front
  const sample = (x, y, z, t) => {
    if (previous !== t) {
      front = linkFields(document, { ...world.environment, 'time.seconds': t })('survey.front')
      previous = t
    }
    return front(at(x, y, z))
  }
  const distance = (t) =>
    locate(
      (r) => (index ? sample(r, 0, 0, t) : sample(0, 72 + r, -60, t)),
      (extent * t) / periodSeconds,
      extent * 0.003,
    )
  const event = (x, z) => {
    const intended = (periodSeconds * Math.hypot(x, z)) / extent
    const resolved = locate((t) => sample(x, 0, z, t), intended, 0.036)
    assert(Math.abs(resolved - intended) <= criteria.arrivalSeconds)
    return { intended, resolved, first: Math.ceil(resolved * fps), r: Math.hypot(x, z) }
  }
  const marks = index ? shots.desert.marks.map(({ position: [x, , z] }) => event(x, z)) : []
  const base = distance(shots.still.seconds)
  const output = {}
  const original = scanPolicy(16, 1306)
  for (const n of spp) {
    const sampled = render.define(
      'observed',
      original,
      render.override(pathSamples({ spp: n, seed: 1306 })),
    )
    const configured = readPolicy(render.parse(render.serialize(sampled)))
    assert.equal(configured.spp, n)
    let values
    for (const order of selections) {
      const rows = order.map((i) => ({ n: i, position: distance(i / fps) }))
      if (!values) values = rows
      for (const row of rows) assert.deepEqual(row, values[row.n])
    }
    let maxError = 0
    for (const { n, position } of values) {
      if (n === 0) assert.equal(position, null)
      else {
        assert(position !== null)
        maxError = Math.max(maxError, Math.abs(position - (extent * n) / count))
      }
    }
    assert(maxError <= criteria.waveM)
    const events = marks.map(({ r, first }) => {
      const arrivals = values.filter(
        ({ n, position }) => n && position >= r && (values[n - 1].position ?? 0) < r,
      )
      assert.deepEqual(
        arrivals.map((x) => x.n),
        [first],
      )
      return first
    })
    output[n] = {
      maxError,
      events,
      timeline: digest(JSON.stringify(values)),
      selected: seek.map((i) => values[i]),
    }
  }
  assert.deepEqual(output[16], output[64])
  assert.deepEqual(output[16], output[256])
  return { frame, base, marks, output }
}
const evidence = []
for (const [k, radius] of shots.desert.radiiM.entries()) {
  const weight = shots.structure.verticalWeights[k]
  const rows = []
  for (const index of [0, 1]) {
    const source = scanFrame(index, { weight, radius })
    const reach = index ? radius : shots.structure.reachM / weight
    const a = measure(source, index, reach)
    if (k !== 2) assert.deepEqual(measure(recompose(source), index, reach), a)
    const target = index ? expected.frontM[k] : expected.verticalM[k]
    assert(Math.abs(a.base - target) <= criteria.waveM)
    console.log(k, index, a.base, a.output[16].events, a.output[16].maxError)
    rows.push(a)
  }
  evidence.push(rows)
}
assert.deepEqual(evidence[0], evidence[2])
writeFileSync(
  process.argv[2],
  JSON.stringify({ fps, count, seek, orders: ['forward', 'reverse', 'seek'], evidence }, null, 2) + '\n',
)
