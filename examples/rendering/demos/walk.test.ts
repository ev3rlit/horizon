import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lookAt } from '@everlight/rendering/host'
import { sampleRaster } from '@everlight/rendering/features'
import { angles, explore } from './walk'
import { demos } from './gallery'
import { inlet, levelAt } from './inlet/ridge'
import { room } from './room'
import { coast } from './coast'
import { expedition } from './expedition'
import { armor } from './studio/armor'
import { shop } from './life/district'
import type { Demo, Input, Frame, Vec3 } from './spec'

const idle: Input = { keys: new Set(), dt: 1 / 60, time: 0 }
function play(demo: Demo) {
  const step = explore(demo)
  let time = 0
  return (keys: string[] = [], input: Partial<Input> = {}) => {
    const dt = input.dt ?? idle.dt
    return step({ ...idle, ...input, keys: new Set(keys), time: (time += dt) })
  }
}
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const heading = ({ eye, target }: Frame) => angles(eye, target)
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + ' ≠ ' + b)

test('every gallery scene keeps the original shot until input, then accepts drag and zoom', () => {
  for (const demo of demos) {
    const source = demo.create()({ ...idle, time: idle.dt })
    const next = play(demo)
    const first = next()
    assert.deepEqual(first.eye, source.eye)
    assert.deepEqual(first.target, source.target)
    assert.equal(first.fov, source.fov)
    const moved = next([], { look: [0.32, 0.11], zoom: Math.log(2) })
    assert.ok(distance(first.target, moved.target) > 0.001, demo.title)
    const original = first.scene?.camera.fov ?? first.fov ?? 0.83
    close(Math.tan(moved.fov! / 2), Math.tan(original / 2) / 2)
    const held = next()
    assert.equal(held.fov, moved.fov)
    if (!demo.navigation) {
      assert.deepEqual(held.eye, moved.eye)
      const advanced = next(['KeyW'])
      assert.ok(distance(advanced.eye, held.eye) > 0.01, demo.title)
      if (demo.id === 4) assert.deepEqual(held.secondary, first.secondary)
    }
  }
})

test('motion follows the new heading, normalizes diagonal speed and leaves scene actions live', () => {
  const a = play(shop),
    b = play(shop)
  const start = a([], { look: [Math.PI / 2, 0] })
  const right = a(['KeyW'], { dt: 0.1 })
  const fast = b(['KeyW', 'KeyD', 'ShiftRight'], { dt: 0.1 })
  close(right.eye[2], start.eye[2])
  close(right.eye[0], 0.27)
  close(distance(start.eye, fast.eye), 0.27 * 2.5)
  assert.equal(a([], { action: 'HUD 구매' }).metrics.인수, 2)
  assert.deepEqual(a(['KeyK']).eye, start.eye)
})

test('D06 can walk beyond the front row and slides to a stop before the display, partition and walls', () => {
  const next = play(room)
  const start = next()
  const yaw = Math.atan2(-0.22 - start.eye[0], start.eye[2] + 1.15)
  const walk = next(['KeyW'], { dt: 2, look: [yaw - heading(start).yaw, 0] })
  assert.ok(walk.eye[2] < 1.08)
  assert.ok(Math.hypot(walk.eye[0] + 0.22, walk.eye[2] + 1.15) >= 1.11)
  const alongWall = play(room)
  const side = alongWall([], { action: '시점 변경' })
  alongWall(['KeyA'], { action: '붉은 벽 이동', dt: 0.42, look: [-heading(side).yaw, 0] })
  const stop = alongWall(['KeyW', 'ShiftLeft'], { dt: 2 })
  assert.ok(stop.eye[0] >= -3.52 && stop.eye[2] > 0.45, String(stop.eye))
  assert.ok(stop.eye[2] < 1.08)
  assert.equal(stop.probes, side.probes)
  const back = next(['KeyS', 'ShiftLeft'], { dt: 4 })
  assert.ok(back.eye[2] <= 4.72)
})

test('D08 follows the actual height raster and mean water, and publishes its live lens', () => {
  const next = play(coast)
  const start = next()
  const yaw = Math.PI / 2 - heading(start).yaw
  const first = next(['KeyW'], { dt: 0.1, look: [yaw, 0.15], zoom: 0.35 })
  close(first.eye[0] - start.eye[0], 0.28)
  close(first.eye[2], start.eye[2])
  assert.equal(first.scene!.camera.fov, first.fov)
  assert.deepEqual(first.scene!.camera.rotation, lookAt(first.eye, first.target))
  const ground = inlet()
  const checkHeight = (frame: Frame) => {
    const [x, y, z] = frame.eye
    close(y, Math.max(levelAt(z), sampleRaster(ground, x, z, { filter: 'cubic' })) + 1.67)
  }
  checkHeight(first)
  const second = next(['KeyW', 'ShiftLeft'], { dt: 0.1, look: [2 * Math.PI, 0] })
  close(second.eye[0] - first.eye[0], 0.7)
  checkHeight(second)
  assert.deepEqual(next([], { action: '능선' }).eye, start.eye)
  const shore = next([], { action: '해질녘 물가' })
  assert.equal(shore.metrics.입수, '1회')
  checkHeight(next(['KeyD']))
})

test('D14 and D16 use the camera that produced the clicked frame', () => {
  const buy = play(shop)
  buy([], { look: [0.65, 0] })
  assert.equal(buy([], { pointer: { x: 0.5, y: 0.5 } }).metrics.인수, 0)
  buy(['KeyK'])
  buy([], { zoom: Math.log(2) })
  assert.equal(buy([], { pointer: { x: 0.7, y: 0.5, aspect: 1 } }).metrics.인수, 2)
  assert.equal(buy([], { pointer: { x: 0.7, y: 0.5, aspect: 2 } }).metrics.인수, 2)
  const pick = play(armor)
  pick([], { zoom: Math.log(2) })
  assert.equal(pick([], { pointer: { x: 0.2, y: 0.4 } }).metrics.선택, '좌현')
  pick([], { look: [Math.PI, 0] })
  assert.equal(pick([], { pointer: { x: 0.2, y: 0.4 } }).metrics.선택, '없음')
})

test('D19 drag orbits the moving rover, D20 drag turns the walker and neither changes autopilot', () => {
  for (const demo of expedition) {
    const a = play(demo),
      b = play(demo)
    const start = a()
    const turned = a([], { look: [Math.PI / 2, -0.1] })
    const moving = a(['KeyW'], { dt: 0.1 })
    if (demo.id === 19) {
      assert.ok(distance(start.eye, turned.eye) > 4)
      assert.ok(moving.eye[2] < turned.eye[2])
      assert.ok(moving.eye[0] === turned.eye[0])
    } else {
      assert.deepEqual(start.eye, turned.eye)
      assert.ok(moving.eye[0] > turned.eye[0])
      close(moving.eye[2], turned.eye[2])
    }
    const c = play(demo)
    const opts = { action: demo.actions[0], dt: 0.1 }
    b([], opts)
    c([], opts)
    const inspected = b([], { dt: 0.1, look: [0.7, -0.2] })
    const straight = c([], { dt: 0.1 })
    assert.deepEqual(inspected.metrics, straight.metrics)
    assert.notDeepEqual(inspected.target, straight.target)
    const reset = b(['KeyK']),
      untouched = c()
    assert.deepEqual(reset.eye, untouched.eye)
    assert.deepEqual(reset.target, untouched.target)
  }
})
