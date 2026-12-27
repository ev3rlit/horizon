import { strict as assert } from 'node:assert'
import test from 'node:test'
import * as T from 'three'
import type { Device } from '../src/types'
import { createBounce, createCape, drop, wind } from '../src/force'
import { fabric, bristles, rope } from '../src/force-physics'
import { windAt } from '../src/force-wind'

const dt = 1 / 60
const off = { bones: false, contacts: false, surface: false }
const inputs = (d: Device) => Object.fromEntries(d.controls.map((c) => [c.key, c.initial]))
const loops = (ticks: number, fn: () => void) => {
  for (let i = 0; i < ticks; i++) fn()
}

test('05A · fall from 2 m matches sqrt(2h/g), no acceleration in zero gravity', () => {
  for (const g of [9.81, 1.62, 0]) {
    const sim = createBounce()
    sim.release()
    loops(180, () => sim.step(dt, g, 100, 20, false))
    if (g > 0) assert.ok(Math.abs(sim.stats.firstContact - Math.sqrt(4 / g)) < dt)
    else {
      assert.equal(sim.stats.firstContact, -1)
      assert.equal(sim.height, 2)
      sim.toss()
      sim.step(dt, 0, 100, 20)
      assert.ok(Math.abs(sim.x - 0.02) < 1e-9)
      sim.step(dt, 9.81, 100, 20, true, 90)
      assert.ok(sim.vx > 1.2)
      loops(30, () => sim.step(dt, 9.81, 100, 20, true, 90))
      assert.ok(sim.stats.wallHits > 0)
      assert.ok(Math.abs(sim.x) <= 0.66)
    }
  }
})

test('05A · tension, damping and explicit actuator work have distinct effects', () => {
  function trial(tension: number, damping: number, load = 0) {
    const sim = createBounce()
    sim.release(load ? 0.84 : 2)
    loops(185, () => {
      sim.step(dt, 9.81, tension, damping, true, 0, load)
      assert.ok(sim.height >= sim.displacement - 1e-8)
    })
    assert.ok(!sim.stats.leak && !sim.stats.bottomed)
    assert.ok(sim.stats.impulse > 0)
    return sim.stats
  }
  const control = trial(100, 20),
    slack = trial(60, 20),
    damp = trial(100, 70)
  assert.equal(control.firstContact, slack.firstContact)
  assert.ok(slack.deepest > control.deepest + 0.035)
  assert.ok(slack.releaseTime > control.releaseTime)
  assert.ok(damp.peak < control.peak)
  assert.ok(control.peak > control.secondPeak && control.secondPeak > 0)
  const tucked = trial(100, 20, 1),
    active = trial(100, 20, 2)
  assert.equal(tucked.firstContact, active.firstContact)
  assert.equal(tucked.activeWork, 0)
  assert.ok(active.activeWork > 0 && active.peak > tucked.peak)
})

test('05A · actual trial handoff is exclusive and preserves position, velocity and spin', () => {
  const d = drop.create(),
    v = inputs(drop)
  d.step(v, 0, off)
  v.toss++
  loops(10, () => d.step(v, dt, off))
  const initial = d.send()
  assert.ok(initial && initial.speed < 0 && initial.height < 2 && initial.vx && initial.spin)
  assert.equal(d.send(), undefined)
  d.reset()
  d.step({ ...v, toss: 0 }, 0, off)
  assert.equal(d.send(), undefined)
  d.receive(initial)
  assert.deepEqual(d.send(), initial)
  d.receive(initial)
  const bench = createBounce()
  bench.setState(initial)
  bench.catch()
  bench.step(dt, 9.81, 100, 20)
  assert.deepEqual(bench.state(), initial)
  v.load = 2
  d.step(v, 0, off)
  assert.equal(d.send(), undefined)
})

test('05A · the rendered membrane center follows contact while the rim stays fixed', () => {
  const d = drop.create(),
    v = inputs(drop)
  d.step(v, 0, off)
  v.release++
  loops(42, () => d.step(v, dt, off))
  const target = d.root.getObjectByName('탄성막 · 중심 접촉') as T.Mesh
  const pos = target.geometry.getAttribute('position')
  assert.ok(pos.getY(0) < -0.1)
  for (let i = pos.count - 48; i < pos.count; i++) assert.equal(Math.abs(pos.getY(i)), 0)
  d.reset()
  d.step(inputs(drop), 0, off)
  assert.equal(pos.getY(0), 0)
})

test('05B · 30-tick gust has spatial support and inertia independent of pin state', () => {
  assert.ok(windAt(-0.82, 0.17, 28, 7) > 5)
  assert.equal(windAt(1.49, 0.25, 28, 7), 0)
  assert.ok(windAt(1.49, 0.25, 67, 7) > 5)
  const d = wind.create(),
    v = inputs(wind)
  d.step(v, 0, off)
  v.gust++
  loops(30, () => d.step(v, dt, off))
  assert.ok(parseFloat(String(d.read()['풍속 · 천 / 줄'])) > 0)
  d.step(v, dt, off)
  assert.equal(parseFloat(String(d.read()['풍속 · 천 / 줄'])), 0)
  assert.ok(parseFloat(String(d.read()['천 / 줄 변위'])) > 10)
  assert.equal(d.read()['고정점 오차'], '0.00 mm')
  v.pin = 0
  d.step(v, dt, off)
  assert.equal(d.read()['우측 고정핀'], '풀림')
  d.reset()
  d.step(inputs(wind), 0, off)
  assert.equal(d.read()['천 / 줄 변위'], '0.00 / 0.00 cm')
})

test('05B · pin release, root constraints and independent bristle inertia', () => {
  const f = fabric(1.13, 0.94),
    line = rope(),
    fur = bristles()
  const start = f.points[0].position,
    tip = f.points[f.cols].position
  loops(25, () => {
    f.step(7, 0, true)
    line.step(6, dt)
    fur.step(6, dt, 0)
  })
  assert.deepEqual(f.points[f.cols].position, tip)
  loops(25, () => f.step(5, 0, false))
  assert.deepEqual(f.points[0].position, start)
  assert.ok(f.points[f.cols].position[1] < -0.1)
  assert.equal(line.points[0].position[2], 0)
  assert.ok(line.points[5].position[2] > 0.1)
  assert.equal(line.points.at(-1)!.position[2], 0)
  assert.deepEqual(fur.guides[0].knots[0], [0, 0, 0])
  assert.ok(fur.guides[0].knots[2][2] > 0.01)
})

test('07 · reusing the cloth with an inertial input does not alter the original state', () => {
  const a = createCape(),
    b = createCape()
  const geometry = (s: typeof a) =>
    (s.root.getObjectByName('직물 · 가장자리') as T.Mesh).geometry.getAttribute('position')
  const rest = geometry(b).array.slice()
  a.step(dt, 0, 40)
  assert.ok(a.tipDeflection() < 0)
  assert.equal(b.tipDeflection(), 0)
  assert.notDeepEqual(geometry(a).array, rest)
  assert.deepEqual(geometry(b).array, rest)
  a.reset()
  assert.equal(a.tipDeflection(), 0)
  assert.deepEqual(geometry(a).array, rest)
})

test('05A · material coordinates remain fixed during lateral flight and deform at actual contact', () => {
  const station = drop.create(),
    v = inputs(drop)
  station.step(v, 0, off)
  const net = station.root.getObjectByName('탄성막 · 중심 접촉') as T.Mesh
  const pos = net.geometry.getAttribute('position')
  const before = Array.from(pos.array)
  v.toss++
  loops(28, () => station.step(v, dt, off))
  assert.deepEqual(Array.from(pos.array), before)
  loops(14, () => station.step(v, dt, off))
  const trial = station.root.getObjectByName('시험구')!.parent!
  const x = trial.position.x,
    y = trial.position.y
  assert.ok(x > 0.45)
  let lowest = Infinity
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - x,
      z = pos.getZ(i)
    assert.equal(pos.getX(i), before[i * 3])
    assert.equal(z, before[i * 3 + 2])
    if (Math.hypot(dx, z) < 0.07) lowest = Math.min(lowest, pos.getY(i))
    assert.ok(Math.hypot(dx, pos.getY(i) + 0.56 - y, z) >= 0.17 - 1e-5)
  }
  assert.ok(lowest < -0.1)
  assert.ok(lowest < pos.getY(0))
  assert.equal(station.read()['관통 깊이'], '0.00 mm')
  assert.match(station.trace!('탄성막 · 중심 접촉'), /tension 100%/)
  assert.match(station.trace!('기준구'), /기준 칸/)
})

test('05A · rigid first contact is visible even when it starts and ends between display frames', () => {
  const station = drop.create(),
    v = inputs(drop),
    inspect = { ...off, contacts: true }
  v.membrane = 0
  station.step(v, 0, inspect)
  assert.equal(station.root.getObjectByName('고정판 · 접촉')!.visible, true)
  v.release++
  loops(39, () => station.step(v, dt, inspect))
  assert.equal(station.read()['접촉 · 현재 틱'], '접촉')
  assert.ok(parseFloat(String(station.read()['현재 충격량'])) > 5)
  const marker = station.root.getObjectByName('접촉면 · 시험')!
  assert.equal(marker.visible, true)
  const before = station.read()
  station.step(v, 0, off)
  assert.deepEqual(station.read(), before)
  assert.equal(marker.visible, false)
  station.step(v, dt, inspect)
  assert.equal(marker.visible, false)
  assert.equal(station.read()['접촉 · 현재 틱'], '분리')
})

test('05A · creature bends only after impact, and a returned ball keeps a separate state', () => {
  const station = drop.create(),
    v = inputs(drop)
  station.step(v, 0, off)
  const transfer = station.send()!
  v.load = 2
  station.step(v, dt, off)
  station.receive({ ...transfer, height: 1.07, speed: -1.2 })
  station.step(v, 0, off)
  assert.equal(station.read()['회수한 공'], '공 모드에서 재개')
  v.release++
  loops(20, () => station.step(v, dt, off))
  assert.equal(station.read()['시험 · 발 지지'], '0개')
  assert.equal(station.read()['다리 굽힘'], '0.0 %')
  loops(9, () => station.step(v, dt, off))
  assert.equal(station.read()['시험 · 발 지지'], '4개')
  assert.ok(parseFloat(String(station.read()['다리 굽힘'])) > 10)
  v.load = 0
  station.step(v, 0, off)
  const back = station.send()!
  assert.equal(back.height, 1.07)
  assert.equal(back.speed, -1.2)
})

test('05B · returning the pin reels in only the loose corner, with no whole-cloth reset', () => {
  const f = fabric(1.21, 1.02, 6, 7)
  loops(42, () => f.step(6, 0, false))
  const right = f.points[f.cols].position
  const rest = f.initial.particles[f.cols].position
  const distance = (a: readonly number[], b: readonly number[]) =>
    Math.hypot(...a.map((q, k) => q - b[k]))
  assert.ok(distance(right, rest) > 0.3)
  f.step(6, 0, true)
  assert.ok(f.remaining > 0)
  assert.ok(distance(f.points[f.cols].position, right) < 0.027)
  assert.ok(Math.abs(f.points.at(-1)!.position[2]) > 0.02)
  loops(88, () => f.step(6, 0, true))
  assert.equal(f.remaining, 0)
  assert.deepEqual(f.points[f.cols].position, rest)
  assert.deepEqual(f.points[0].position, f.initial.particles[0].position)
})

test('05B · reference marker and spatial readouts follow the simulated anchors, not the bracket', () => {
  const d = wind.create(),
    v = inputs(wind),
    show = { bones: true, contacts: true, surface: true }
  v.direction = 67
  v.speed = 7
  loops(25, () => d.step(v, dt, show))
  const facts = d.read()
  const [branch, fur] = String(facts['가지 / 털 변위']).split(' / ').map(parseFloat)
  assert.ok(branch > 10 && fur < 0.01)
  assert.match(d.trace!('송풍기 방향'), /direction 67°/)
  assert.match(d.trace!('비교용 고정 가닥'), /비교 가닥/)
  const marker = d.root.getObjectByName('고정점')!
  const fabric = d.root.getObjectByName('직물 · 가장자리') as T.Mesh
  d.root.updateMatrixWorld(true)
  const corner = fabric.localToWorld(
    new T.Vector3().fromBufferAttribute(fabric.geometry.getAttribute('position'), 0),
  )
  assert.ok(marker.getWorldPosition(new T.Vector3()).distanceTo(corner) < 0.002)
  v.pin = 0
  loops(20, () => d.step(v, dt, show))
  v.pin = 1
  d.step(v, dt, show)
  assert.equal(d.read()['우측 고정핀'], '회수 중')
  assert.match(d.trace!('우측 고정핀 회수 줄'), /회수 중/)
  d.step(v, 0, off)
  assert.equal(marker.parent!.visible, false)
})

test('05B · inspecting the last gust tick must preserve wind readings and plate braking is independent', () => {
  const station = wind.create(),
    v = inputs(wind)
  station.step(v, 0, off)
  v.gust++
  loops(30, () => station.step(v, dt, off))
  const last = station.read()
  assert.ok(parseFloat(String(last['풍속 · 천 / 줄'])) > 1)
  station.step(v, 0, { bones: true, surface: true, contacts: true })
  assert.deepEqual(station.read(), last)
  station.step(v, dt, off)
  assert.equal(parseFloat(String(station.read()['풍속 · 천 / 줄'])), 0)
  station.reset()
  v.gust = 0
  v.brake++
  loops(37, () => station.step(v, dt, off))
  const brake = station.read()
  assert.ok(parseFloat(String(brake['받침 가속도'])) < 0)
  assert.equal(brake['풍속 · 가지 / 등'], '0.00 / 0.00 m/s')
  assert.match(station.trace!('이동 받침'), /brake/)
})
