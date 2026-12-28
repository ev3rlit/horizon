import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateGestures, schedule, type Gesture } from './comparison-v5'
import { defaults } from './parameters'

test('v5 sends a mirrored native pointer schedule with one release at 1260 ms', () => {
  const forward = schedule(1580, 2080)
  const back = schedule(2080, 1580)
  assert.equal(forward.length, 52)
  assert.equal(forward[0].type, 'mousePressed')
  assert.equal(forward.at(-2)!.at, 1100)
  assert.deepEqual(forward.at(-1), { type: 'mouseReleased', value: 2080, at: 1260 })
  for (const [i, event] of forward.entries()) {
    assert.equal(event.at, back[i].at)
    assert.equal(event.value + back[i].value, 3660)
    if (i > 0 && i <= 50) {
      assert.equal(event.type, 'mouseMoved')
      assert.equal(event.at, i * 22)
      assert.equal(event.value, 1580 + i * 10)
    }
  }
  assert.throws(() => schedule(2040, 1580))
  assert.throws(() => schedule(1580, 1580))
})

function traces(): Gesture[] {
  return Array.from({ length: 6 }, (_, i) => {
    const from = i % 2 === 0 ? 1580 : 2080
    const target = 3660 - from
    const path = schedule(from, target)
    const down = 2000 * i + 1
    const up = down + 1260
    const inputs = path.slice(1, -1).map(({ value, at }) => ({ at: down + at, value, trusted: true }))
    const display = [...inputs, { value: target, at: up }].map(({ at, value }, j) => ({
      input: { values: { ...defaults, bedLength: value }, preview: at !== up, at },
      frame: 100 * i + j,
      revision: 100 * i + j + 1,
      started: at + 3,
      built: at + 5,
      done: at + 12,
      seen: at + 17,
      camera: { fov: 0.4 },
      size: [1198, 854] as [number, number],
      matte: true,
      rebuilt: ['frame'],
      handles: 150,
      bytes: 23000,
      meshes: 107,
    }))
    return {
      down,
      up,
      from,
      target,
      downTrusted: true,
      upTrusted: true,
      inputs,
      display,
      sent: path.map((p) => p.at),
    }
  })
}
test('all six gestures must pass separately and successive frames need matching events', () => {
  const r = traces()
  assert.equal(evaluateGestures(r).passed, true)
  r[5].display.splice(3, 6)
  const bad = evaluateGestures(r)
  assert.ok(bad.worst.allP95 > 100)
  assert.equal(bad.passed, false)
  r[5].display[0].frame = 0
  assert.throws(() => evaluateGestures(r), /backwards/)
  const tampered = traces()
  tampered[0].display[0].input.at--
  assert.throws(() => evaluateGestures(tampered), /matching/)
  assert.throws(() => evaluateGestures(traces().slice(0, 5)))
})
test('a detail-only trace is a measured failure, a missing release or untrusted event is invalid', () => {
  const r = traces()
  r[0].display.splice(0, 50)
  const result = evaluateGestures(r)
  assert.equal(result.worst.p95, null)
  assert.equal(result.worst.firstSecond, 0)
  assert.equal(result.passed, false)
  r[0].inputs[0].trusted = false
  assert.throws(() => evaluateGestures(r))
  r[0].inputs[0].trusted = true
  r[0].display = []
  assert.throws(() => evaluateGestures(r))
})
test('retained handles, wrong endpoints and reversed input cannot pass by averaging', () => {
  const r = traces()
  r[4].display.at(-1)!.handles++
  assert.equal(evaluateGestures(r).passed, false)
  r[4].inputs[4].value = 1580
  assert.throws(() => evaluateGestures(r), /Reversed/)
  r[2].from = 2040
  assert.throws(() => evaluateGestures(r))
})
