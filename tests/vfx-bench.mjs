import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { seconds } from 'everlight-engine/composition'
import {
  burstAt,
  compileVfx,
  compileVfxSequence,
  emission,
  space,
  sparks,
  vfx,
  vfxSequence,
} from 'everlight-engine/vfx'

function take(r) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const site = space('Bench', 'm')
const location = (i) => emission(site, [1, 0, 2], [0, 1, 1], i)
const effect = (count) => vfx('Fire', sparks('hot', count))
const times = Array.from({ length: 80 }, (_, i) => ((i * 991) % 3499) / 10000)
function measure(action, expected) {
  const samples = []
  for (let i = 0; i < 6; i++) {
    const start = performance.now()
    const x = action()
    const elapsed = performance.now() - start
    assert.equal(x, expected)
    if (i) samples.push(elapsed)
  }
  return { medianMs: samples.toSorted((a, b) => a - b)[2], samples }
}
function frames(count) {
  const plan = compileVfx(effect(count))
  const instance = take(plan.spawn(location(71)))
  const buffer = plan.createBuffer()
  function objects() {
    let sum = 0
    for (const t of times) {
      const layer = take(instance.read(t)).layers[0]
      for (const point of layer.points) sum += point.position[1]
    }
    return sum
  }
  function packed() {
    let sum = 0
    for (const t of times) {
      const data = take(instance.readInto(buffer, t))
      for (let i = 1; i < data.positions.length; i += 3) sum += data.positions[i]
    }
    return sum
  }
  const expected = objects()
  return {
    count,
    frames: times.length,
    objects: measure(objects, expected),
    packed: measure(packed, expected),
  }
}
function edit(count) {
  const input = effect(12)
  const bursts = Array.from({ length: count }, (_, i) => burstAt(seconds(i / 10), location(i)))
  const reference = compileVfxSequence(vfxSequence(input, bursts))
  let finish
  const results = measure(() => {
    let plan = compileVfxSequence(vfxSequence(input))
    for (const b of bursts) plan = take(plan.branch(b.at, b))
    finish = plan
    return plan.peak
  }, reference.peak)
  assert.deepEqual(finish.ir, reference.ir)
  for (const t of [0, 0.35, 1.4, (count - 1) / 10, count / 10])
    assert.deepEqual(finish.read(t), reference.read(t))
  return { count, ...results }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      warmup: 1,
      edits: [64, 256].map(edit),
      batches: [64, 1024, 4096].map(frames),
    },
    null,
    2,
  ),
)
