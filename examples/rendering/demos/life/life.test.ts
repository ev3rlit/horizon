import assert from 'node:assert/strict'
import test from 'node:test'
import { meadow, pontoon } from './upland'
import { walk } from './carrier'
import { branch, market, rescue } from './decisions'
import { hitSign, shop } from './district'
import { life } from './index'
import { validateWorld } from '@everlight/rendering/host'
import { shapes } from '../kit'

const tick = { dt: 1 / 60, time: 0, keys: new Set<string>() }

test('D09 · visual density does not alter grassland wetness, wet footprints or movement', () => {
  const a = meadow(),
    b = meadow()
  b.run(0, '밀도 전환')
  for (let i = 0; i < 600; i++) {
    const action = i === 40 ? '바람 반전' : i === 130 ? '비와 눈' : undefined
    a.run(1 / 60, action)
    b.run(1 / 60, action)
    const x = a.read(),
      y = b.read()
    assert.deepEqual(x.wet, y.wet)
    assert.deepEqual(x.prints, y.prints)
    assert.equal(x.x, y.x)
    assert.ok(x.precipitation.length >= y.precipitation.length)
    for (const p of x.precipitation)
      assert.ok(p.y >= 2.98 || p.x < 1.5 || p.x > 5.5 || Math.abs(p.z) >= 2.5)
    for (const p of x.prints) assert.ok(p.x < 1.5)
    if (i === 120) assert.ok(x.prints.length > 0)
  }
  assert.ok(a.read().sheltered)
  assert.equal(a.read().moisture, 0)
  a.run(1, '강수 전환')
  assert.equal(a.read().precipitation.length, 0)
})

test('D10 · load failure is pinned to one simulation tick across display rates and decorative debris', () => {
  for (const heavy of [true, false]) {
    const expected = pontoon(heavy)
    expected.step(10)
    for (const fps of [24, 60, 144]) {
      const sim = pontoon(heavy)
      for (let i = 0; i < 10 * fps; i++) sim.step(1 / fps)
      const actual = sim.read()
      assert.deepEqual(actual, expected.read())
      assert.equal(actual.clear, !heavy)
      assert.equal(actual.events.length, 1)
      assert.equal(actual.events[0], heavy ? 'joint:354' : 'arrive:956')
      if (heavy) assert.ok(actual.cart < 0)
    }
  }
  const display = life[1].create()
  const decorated = display({ ...tick, action: '과적 출발', dt: 4 })
  const plain = display({ ...tick, action: '파편 전환', dt: 0 })
  assert.equal(plain.metrics.고정구, '파손')
  assert.equal(plain.instances.length + 7, decorated.instances.length)
  assert.equal(plain.metrics['사건 틱'], decorated.metrics['사건 틱'])
})

test('D11 · corrected foot stays stationary relative to stair or platform for either height', () => {
  for (const size of [1, 1.24]) {
    let prior = walk(0, true, size)
    for (let i = 1; i < 600; i++) {
      const body = walk(i / 60, true, size)
      body.feet.forEach((foot, k) => {
        const last = prior.feet[k]
        if (foot.plant && last.plant) {
          assert.ok(Math.abs(foot.x - body.shift - (last.x - prior.shift)) < 1e-8)
          assert.equal(foot.y, last.y)
        }
        assert.ok(Math.hypot(foot.x - body.x, foot.y + 0.08 * size - body.hip) < size)
      })
      prior = body
    }
    assert.equal(prior.landings, 14)
    assert.equal(prior.shift, 1.55)
    assert.equal(prior.look, 1)
    assert.ok(walk(0.23, false, size).feet.some((f) => f.drift > 0.09))
  }
})

test('D12 · the same navigation graph detours when closed, consumes one lift charge only on request', () => {
  const closed = branch('close'),
    assisted = branch('lift'),
    direct = branch('open')
  assert.deepEqual(closed.waypoints, [0, 1, 2, 3, 4, 5])
  assert.deepEqual(assisted.waypoints, [0, 1, 4, 5])
  assert.equal(assisted.cost, direct.cost)
  assert.ok(closed.cost > direct.cost)
  assert.equal(assisted.charges, 0)
  assert.equal(closed.charges, 1)
  assert.deepEqual(branch('close'), closed)
})

test('D14 · HUD, spatial and automatic commands share the same authoritative two-crate transaction', () => {
  for (const source of ['HUD', '안내판', '자동'] as const) {
    const m = market()
    try {
      m.buy(source)
      m.retry()
      if (source === '자동') m.buy(source)
      const { cash, items, stock, orders } = m.read()
      assert.deepEqual({ cash, items, stock, orders }, { cash: 12, items: 2, stock: 6, orders: 1 })
    } finally {
      m.close()
    }
  }
})
test('D14 · only an unobstructed sign is pickable, including at enlarged size', () => {
  const run = shop.create(),
    pointer = { x: 0.5, y: 0.5 }
  run({ ...tick, action: '표지 가리기' })
  assert.equal(run({ ...tick, pointer }).metrics.인수, 0)
  assert.equal(run({ ...tick, action: '안내판 구매' }).metrics.잔액, '20 코인')
  run({ ...tick, action: '표지 가리기' })
  assert.equal(run({ ...tick, pointer }).metrics.인수, 2)
  assert.equal(run({ ...tick, pointer: { x: 0.1, y: 0.5 } }).metrics.인수, 2)
  assert.ok(!hitSign({ x: 0.59, y: 0.5 }, 1))
  assert.ok(hitSign({ x: 0.59, y: 0.5 }, 1.32))
})

test('D15 · a stale repair cannot repay or consume parts after delay, loss or a new epoch', () => {
  for (const fault of ['loss', 'delay', 'reconnect'] as const) {
    const t = rescue(fault)
    try {
      t.advance(0.38)
      const a = t.read()
      assert.equal(a.near, 1)
      assert.equal(a.far, fault === 'reconnect' ? undefined : 0)
      assert.equal(a.converged, false)
      t.advance(0.4)
      assert.ok(t.read().stale)
      t.advance(0.5)
      const b = t.read()
      assert.deepEqual(
        [b.parts, b.events, b.near, b.far, b.converged, b.latency],
        [3, 1, 1, 1, true, 1150],
      )
      assert.ok(b.bytes > a.bytes)
      t.advance(2)
      assert.deepEqual(t.read(), b)
    } finally {
      t.close()
    }
  }
})
test('Every life scene publishes a validated 3D world for its initial frame and each action', () => {
  for (const demo of life) {
    const run = demo.create()
    for (const [i, action] of [undefined, ...demo.actions].entries()) {
      const frame = run({ ...tick, time: i, dt: 0.51, action })
      validateWorld({
        id: 'district',
        revision: i + 1,
        meshes: [...shapes()],
        surfaces: frame.surfaces,
        instances: frame.instances,
        textures: [],
        lights: [],
        environment: {},
      })
      assert.ok(frame.instances.length > 100 && frame.instances.length < 600)
    }
  }
})
