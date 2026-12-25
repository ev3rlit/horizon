import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  evaluate,
  horizontalFov,
  verticalFov,
  frameTime,
  frameIndex,
  timecode,
  parseWorld,
  Transport,
} from '../packages/engine/src/index'

test('Horizontal camera imports preserve the vertical projection and round trip', () => {
  assert.ok(Math.abs(verticalFov(90, 16 / 9) - 58.71550708558255) < 1e-10)
  for (const aspect of [1, 4 / 3, 9 / 16, 1920 / 800])
    for (const hfov of [20, 65, 90, 121])
      assert.ok(Math.abs(horizontalFov(verticalFov(hfov, aspect), aspect) - hfov) < 1e-10)
  assert.ok(horizontalFov(55, 2.4) > horizontalFov(55, 1.6))
  for (const bad of [-1, 0, Infinity, NaN]) assert.throws(() => verticalFov(90, bad))
  assert.throws(() => verticalFov(180, 1))
})

test('Frame 240 at 24 fps reproduces the playing camera, environment and wind', () => {
  const w = parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  assert.equal(frameTime(240), 10)
  for (const bad of [NaN, Infinity, -1, 1.25]) assert.throws(() => frameTime(bad))
  assert.throws(() => frameTime(12, 0))
  const clock = new Transport(30)
  clock.play()
  for (let i = 1; i <= 240; i++) {
    clock.advance(1 / 24)
    assert.equal(clock.time, frameTime(i))
    assert.deepEqual(evaluate(w, clock.time), evaluate(w, frameTime(i)))
  }
  assert.deepEqual(evaluate(w, frameTime(240)), evaluate(w, frameTime(600, 60)))
})

test('24 fps fixed steps reach the exact loop or stop boundary even at one hour', () => {
  for (const duration of [1, 26, 30, 60, 3600]) {
    const clock = new Transport(duration)
    clock.play()
    for (let i = 1; i <= duration * 24; i++) {
      clock.advance(1 / 24)
      assert.equal(clock.time, frameTime(i % (duration * 24)))
    }
    clock.loop = false
    clock.seek(frameTime(duration * 24 - 1))
    clock.advance(1 / 24)
    assert.equal(clock.time, duration)
    assert.equal(clock.playing, false)
  }
  const clock = new Transport(1)
  clock.play()
  clock.advance(1 / 48)
  assert.equal(clock.time, 1 / 48)
})

test('Eight-kilometer render cells bound eye magnitude without accumulating drift', async () => {
  const { originAxis, originCell } = await import('../packages/engine/src/policy')
  const span = originCell / 2
  assert.equal(originAxis(0), 0)
  assert.equal(originAxis(-0.01), 0)
  assert.equal(originAxis(span - 0.001), 0)
  assert.equal(originAxis(span + 0.001), originCell)
  assert.equal(originAxis(-span - 0.001), -originCell)
  for (let x = -50000; x <= 50000; x += 13.771) {
    const origin = originAxis(x)
    assert.ok(Math.abs(x - origin) <= span)
    assert.ok(Math.abs(Math.fround(x - origin) + origin - x) <= 0.00013)
  }
})

test('A fractional endpoint uses the same final frame for timecode, bookmarks and evaluation', () => {
  const doc = JSON.parse(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  const last = doc.camera.at(-1)
  last.at = 30.03
  const index = frameIndex(last.at)
  assert.equal(index, 721)
  assert.equal(timecode(last.at), '00:30:01')
  doc.bookmarks = [
    { id: 'end', label: '마지막', eye: last.eye, target: last.target, fov: last.fov, frame: index },
  ]
  const world = parseWorld(JSON.stringify(doc))
  const frame = evaluate(world, frameTime(index))
  assert.equal(frame.t, 30.03)
  assert.deepEqual(frame.pose.eye, last.eye)
  doc.bookmarks[0].frame++
  assert.throws(() => parseWorld(JSON.stringify(doc)), /bookmarks.0.frame/)
  assert.equal(frameIndex(30.01), 720)
})
