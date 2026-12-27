import test from 'node:test'
import assert from 'node:assert/strict'
import { land, type Route } from './land'
import { gate, simulate } from './travel'

function replay(route: Route, fps: number, rain = false) {
  const play = simulate(route)
  const first = route === 'ford' ? '자동 주행' : '자동 왕복'
  const keys = new Set<string>()
  if (rain) play.step({ dt: 0, time: 0, keys, action: '비 전환' })
  let gateVisits = 0,
    nearGate = false,
    witness = 0,
    wet = 0
  for (let frame = 0; frame < 45 * fps; frame++) {
    const s = play.step({ dt: 1 / fps, time: frame / fps, keys, action: frame ? undefined : first })
    if (route === 'port') {
      if (Math.abs(s.s - gate) < 1) {
        assert.ok(Math.abs(s.x) > 3.45)
        assert.equal(s.weather, !s.exchanged)
        if (!nearGate) gateVisits++
        nearGate = true
      } else nearGate = false
      if (s.exchanged) witness++
    } else {
      assert.equal(s.depth, Math.max(0, ...s.contacts.map((w) => -w.y)))
      for (const w of s.contacts) assert.equal(w.y, land('ford').ground(w.x, w.s))
      if (s.depth > 0) wet++
    }
    if (s.status === 'complete') break
  }
  const s = play.state
  assert.equal(s.status, 'complete')
  if (route === 'port') {
    assert.equal(gateVisits, 2)
    assert.ok(witness > 0 && s.exchanged && !s.weather)
    assert.deepEqual([s.x, s.s, s.angle], [0, 0, 0])
  } else {
    assert.equal(s.samples, 2)
    assert.ok(wet > 0 && s.s > 123)
    assert.deepEqual([s.entries, s.exit], [2, 2])
  }
  return [s.tick, s.x, s.s, s.elapsed]
}

test('D19 two submerged channels with a dry sandbar, shallow and deep approaches', () => {
  const g = land('ford').ground
  assert.ok(g(0, 53) < 0 && g(0, 62) > 0 && g(0, 72) < 0)
  assert.ok(g(23, 60) < g(0, 53) - 0.25)
  const { mesh } = land('ford')
  // Independently reconstruct the plane of one indexed triangle at a non-grid point.
  const i = mesh.indices.findIndex(
    (t, k) => k % 6 === 0 && mesh.positions[3 * t] === 0 && mesh.positions[3 * t + 2] === -49,
  )
  assert.ok(i >= 0)
  const expected = Array.from(mesh.indices.slice(i, i + 3)).reduce(
    (v, n, k) => v + mesh.positions[n * 3 + 1] * [0.3, 0.5, 0.2][k],
    0,
  )
  assert.ok(Math.abs(expected - g(0.35, 49.1)) < 1e-6)
})

test('D19 the same trip is completed on the same simulation tick at 24, 60 and 144 FPS', () => {
  const reference = replay('ford', 24)
  for (const fps of [60, 144]) assert.deepEqual(replay('ford', fps), reference)
})
test('D19 stop to collect once; an early or repeated input cannot duplicate the sample', () => {
  const p = simulate('ford')
  const step = (keys: string[], dt: number) => p.step({ dt, time: 0, keys: new Set(keys) })
  step(['KeyE'], 0.1)
  assert.equal(p.state.samples, 0)
  step(['KeyW'], 2.7)
  step(['KeyE'], 0.02)
  assert.equal(p.state.samples, 0)
  assert.equal(p.interaction(), undefined)
  step(['ShiftLeft'], 1)
  assert.equal(p.interaction(), '표본 기록')
  assert.ok(Math.abs(28 - p.state.s) < 4)
  step(['KeyE'], 0.3)
  assert.equal(p.state.samples, 1)
  assert.equal(p.interaction(), undefined)
  step([], 0.1)
  step(['KeyE'], 0.3)
  assert.equal(p.state.samples, 1)
  step([], 120)
  assert.equal(p.state.status, 'timeout')
  assert.equal(p.state.elapsed, 120 * 120)
})

test('D20 walking into the closed lock stops the player and prevents remote exchange', () => {
  const p = simulate('port')
  p.step({ time: 0, dt: 10, keys: new Set(['KeyW']) })
  assert.ok(p.state.s < gate && p.state.s > gate - 1.3)
  p.step({ time: 10, dt: 0.05, keys: new Set(['KeyE']) })
  assert.ok(!p.state.exchanged)
})
test('D20 outward and return crossings bypass the closed lock; rain slows travel', () => {
  const shower = replay('port', 24)
  assert.deepEqual(replay('port', 60), shower)
  const wet = replay('port', 24, true)
  assert.ok(wet[0] > shower[0])
  assert.deepEqual(replay('port', 144, true), wet)
})
test('D20 appearance and budget switches preserve the travel and inventory state', () => {
  const main = simulate('port'),
    other = simulate('port')
  for (let i = 0; i < 330; i++) {
    const input = {
      time: i / 10,
      dt: 0.1,
      keys: new Set<string>(),
      action: i === 0 ? '자동 왕복' : undefined,
    }
    const a = main.step(input)
    const b = other.step({
      ...input,
      action: i === 9 ? '경량 전환' : i === 23 ? '표현 전환' : input.action,
    })
    assert.deepEqual([a.x, a.s, a.exchanged, a.elapsed], [b.x, b.s, b.exchanged, b.elapsed])
  }
  assert.equal(main.state.status, 'complete')
  assert.ok(other.state.lean && other.state.stylize)
})

test('D20 offers an exchange at rest inside the warehouse until the plate is taken', () => {
  const port = simulate('port')
  const step = (action?: string) => port.step({ time: 0, dt: 1 / 60, keys: new Set(), action })
  assert.equal(port.interaction(), undefined)
  step('자동 왕복')
  for (let i = 0; i < 60 * 30 && !port.interaction(); i++) step()
  assert.equal(port.interaction(), '장갑판 교환')
  step(port.interaction())
  assert.ok(port.state.exchanged)
  assert.equal(port.interaction(), undefined)
})
