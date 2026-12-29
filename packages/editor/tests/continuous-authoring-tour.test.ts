import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { tourController, tourFloor, useTour, type Pose } from '../src/continuous/tour'

const origin = { x: 0.65, y: 1.7, z: 9.8, yaw: -4, pitch: 11, fov: 52 }
const near = (value: number, expected: number) =>
  assert.ok(Math.abs(value - expected) < 1e-8, `${value} vs ${expected}`)
function rig() {
  let now = 0,
    count = 0,
    edit = false
  const frames = new Map<number, FrameRequestCallback>()
  const host = Object.assign(new EventTarget(), {
    closest: () => edit,
    requestAnimationFrame(callback: FrameRequestCallback) {
      frames.set(++count, callback)
      return count
    },
    cancelAnimationFrame(id: number) {
      frames.delete(id)
    },
  })
  const screen = Object.assign(new EventTarget(), { hidden: false })
  const values: Pose[] = []
  const controls = tourController((p) => values.push(p))
  controls.reset()
  const close = controls.bind(host, screen)
  return {
    ...controls,
    close,
    host,
    screen,
    values,
    get pose() {
      return values.at(-1)!
    },
    get pending() {
      return frames.size
    },
    form(value: boolean) {
      edit = value
      host.dispatchEvent(new Event('focusin'))
    },
    key(code: string, down = true, shiftKey = false, extra: Partial<KeyboardEvent> = {}) {
      const event = Object.assign(new Event(down ? 'keydown' : 'keyup', { cancelable: true }), {
        code,
        shiftKey,
        ...extra,
      })
      host.dispatchEvent(event)
      return event.defaultPrevented
    },
    advance(count: number, ms = 1000 / 60) {
      for (let i = 0; i < count; i++) {
        now += ms
        const batch = [...frames.values()]
        frames.clear()
        for (const cb of batch) cb(now)
      }
    },
  }
}

test('returning to a note restores its exact view and stops movement on the pending frame', () => {
  const tour = rig()
  tour.look(84, 17)
  tour.zoom(-150)
  const recorded = Object.freeze({ ...tour.pose })
  tour.key('KeyW', true, true)
  tour.advance(100)
  assert.notDeepEqual(tour.pose, recorded)
  tour.recall(recorded)
  tour.advance(2)
  assert.deepEqual(tour.pose, recorded)
  assert.equal(tour.pending, 0)
  tour.look(20, 0)
  assert.notEqual(tour.pose.yaw, recorded.yaw)
  tour.close()
})

test('the first camera gesture starts at the restored pose and reset still goes home', () => {
  const pose = { ...origin, yaw: 36, fov: 45, z: 7 }
  const values: Pose[] = []
  const controller = tourController((p) => values.push(p), pose)
  controller.look(16, 8)
  assert.deepEqual(values[0], { ...pose, yaw: 38, pitch: 10 })
  controller.reset()
  assert.deepEqual(values[1], origin)
})

test('tour opens at the specified eye pose and interpolates the 22 stair edges and flat landings', () => {
  function Probe() {
    const { pose } = useTour(false)
    assert.deepEqual(pose, origin)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  for (let i = 0; i <= 11; i++) {
    near(tourFloor(5.55 - i * 0.37), i * 0.17)
    near(tourFloor(0.22 - i * 0.37), 1.87 + i * 0.17)
  }
  for (const z of [1.48, 0.85, 0.22]) near(tourFloor(z), 1.87)
  near(tourFloor(11.5), 0)
  near(tourFloor(-8.6), 3.74)
  const tour = rig()
  tour.key('KeyW', true, true)
  tour.advance(280)
  near(tour.pose.z, -8.6)
  near(tour.pose.y, 5.44)
  assert.ok(
    tour.values.every(
      (p, i) => i === 0 || (p.y >= tour.values[i - 1].y && p.y - tour.values[i - 1].y < 0.05),
    ),
  )
  tour.key('KeyW', false)
  tour.key('ArrowDown', true, true)
  tour.advance(300)
  near(tour.pose.z, 11.5)
  near(tour.pose.y, 1.7)
  tour.close()
})

test('tour controls follow yaw, bound pitch and FOV, and stop at both interior walls', () => {
  const tour = rig()
  tour.look((94 * 360) / 52, -30)
  near(tour.pose.yaw, 90)
  assert.ok(tour.pose.pitch > origin.pitch)
  tour.key('ArrowUp')
  tour.advance(150)
  near(tour.pose.x, 3.65)
  near(tour.pose.z, 9.8)
  tour.key('ArrowUp', false)
  tour.key('KeyS')
  tour.advance(240)
  near(tour.pose.x, -3.65)
  tour.look(360 * 20, 9999)
  near(tour.pose.pitch, -78)
  tour.look(0, -9999)
  near(tour.pose.pitch, 78)
  tour.zoom(-100000)
  near(tour.pose.fov, 28)
  tour.zoom(100000)
  near(tour.pose.fov, 78)
  tour.reset()
  tour.advance(90)
  assert.deepEqual(tour.pose, origin)
  assert.equal(tour.pending, 0)
  tour.close()
})

test('tour uses elapsed time, a normalized diagonal and a faster Shift speed', () => {
  function travel(codes: string[], fps = 60, fast = false) {
    const tour = rig()
    tour.look((4 * 360) / 52, 0)
    codes.forEach((k) => tour.key(k, true, fast))
    tour.advance(fps + 1, 1000 / fps)
    tour.close()
    return Math.hypot(tour.pose.x - origin.x, tour.pose.z - origin.z)
  }
  const distance = travel(['KeyW'])
  assert.ok(distance > 2 && distance < 3.15)
  near(travel(['ArrowUp'], 30), distance)
  near(travel(['KeyW', 'ArrowUp'], 120), distance)
  near(travel(['KeyW', 'ArrowRight']), distance)
  near(travel(['KeyW', 'KeyA']), distance)
  near(travel(['KeyW', 'ArrowDown']), 0)
  assert.ok(travel(['ArrowUp'], 60, true) > distance * 1.5)
})

test('form controls, shortcuts, focus loss and deactivation cannot leave navigation running', () => {
  const tour = rig()
  tour.form(true)
  assert.equal(tour.key('KeyA'), false)
  assert.equal(tour.key('ArrowDown'), false)
  tour.form(false)
  for (const flag of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
    assert.equal(tour.key('KeyD', true, false, flag), false)
  }
  assert.equal(tour.pending, 0)
  assert.equal(tour.key('KeyD'), true)
  tour.advance(4)
  const before = tour.pose
  tour.host.dispatchEvent(new Event('blur'))
  tour.advance(6)
  assert.equal(tour.pose, before)
  tour.key('ArrowLeft')
  tour.advance(3)
  tour.form(true)
  assert.equal(tour.pending, 0)
  tour.form(false)
  tour.key('KeyS')
  tour.screen.hidden = true
  tour.screen.dispatchEvent(new Event('visibilitychange'))
  assert.equal(tour.pending, 0)
  assert.equal(tour.key('KeyW'), false)
  tour.screen.hidden = false
  tour.key('KeyW')
  tour.advance(5)
  tour.key('KeyW', false)
  tour.advance(50)
  assert.equal(tour.pending, 0)
  tour.key('KeyW')
  tour.close()
  assert.equal(tour.pending, 0)
  assert.equal(tour.key('KeyW'), false)
})

test('the camera slides around the canopy post instead of going through it even after a long frame', () => {
  const tour = rig()
  tour.look(((4 + 1.62) * 360) / 52, 0)
  tour.key('KeyW', true, true)
  tour.advance(66, 300)
  near(tour.pose.z, -7.93)
  assert.ok(Math.abs(tour.pose.x - 1.16) < 0.1)
  tour.key('KeyD', true, true)
  tour.advance(15, 50)
  assert.ok(tour.pose.x > 1.49)
  near(tour.pose.z, -8.6)
  tour.key('KeyD', false, true)
  tour.key('KeyA', true, true)
  tour.advance(30, 50)
  near(tour.pose.x, 1.49)
  for (const p of tour.values) assert.ok(p.x <= 0.83 || p.x >= 1.49 || p.z >= -7.93)
  tour.close()
})
