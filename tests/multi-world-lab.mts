import assert from 'node:assert/strict'
import test from 'node:test'
import { Laboratory, firstDifference } from '../examples/multi-world-runtime/lab/laboratory.ts'
import {
  roads,
  complete,
  initial,
  reservation,
  stock,
  sources,
  type Village,
} from '../examples/multi-world-runtime/lab/settlement.ts'

test('measure the cost of advancing all villages together, without rendering', (t) => {
  for (const count of [1, 10, 100]) {
    const lab = new Laboratory(Infinity)
    try {
      lab.advance(40)
      const start = performance.now()
      lab.split(count)
      const restoreMs = performance.now() - start
      lab.advance(10)
      const samples = []
      for (let i = 0; i < 60; i++) {
        const before = performance.now()
        lab.advance()
        samples.push(performance.now() - before)
      }
      samples.sort((a, b) => a - b)
      const ownedStateBytes = lab.worlds.reduce(
        (sum, b) => sum + lab.live.profile(b.handle).ownedStateBytes,
        0,
      )
      assert.ok(ownedStateBytes > 0)
      assert.ok(lab.worlds.every((b) => b.tick === 110))
      t.diagnostic(
        JSON.stringify({ count, restoreMs, p50Ms: samples[29], p95Ms: samples[56], ownedStateBytes }),
      )
    } finally {
      lab.close()
    }
  }
})

function audit(v: Village) {
  const supplies = stock(v)
  const claimed = new Set<number>()
  for (const p of v.people) {
    if (p.job) {
      assert.ok(!claimed.has(p.target), 'double reservation')
      claimed.add(p.target)
    }
    const [resource, amount] = reservation(v, p)
    supplies[resource] += amount
    supplies[p.cargo] += p.amount
  }
  v.patches.forEach(({ pile }, i) => (supplies[sources[i].kind] += pile))
  for (const { stage } of v.plots) {
    supplies[2] += stage > 0 ? 2 : 0
    supplies[1] += Math.max(0, stage - 1) * 2
  }
  const s = v.store
  assert.ok(stock(v).every((n) => n >= 0))
  assert.equal(supplies[1] + s.burned, initial().store.wood + s.logged)
  assert.equal(supplies[2] + roads(v), initial().store.stone + 2 + s.mined)
  assert.equal(supplies[3] + s.eaten, initial().store.food + s.picked)
}

test('autonomous settlement conserves resources through gathering, hauling, building and paving', () => {
  const lab = new Laboratory(Infinity)
  try {
    const jobs = new Set<number>()
    for (let n = 0; n < 900; n++) {
      lab.advance()
      const v = lab.worlds[0].state
      audit(v)
      v.people.forEach((p) => jobs.add(p.job))
      if (n % 20 === 0) assert.deepEqual(v, lab.read(0))
    }
    const v = lab.read(0)
    for (let j = 1; j <= 6; j++) assert.ok(jobs.has(j))
    assert.equal(complete(v), 4)
    assert.ok(roads(v) > 0 && v.store.burned > 0 && v.store.eaten > 0)
  } finally {
    lab.close()
  }
})
test('100 identical controls preserve work, cargo, clock and independent lifetimes', () => {
  const solo = new Laboratory(Infinity),
    lab = new Laboratory(Infinity)
  try {
    for (let i = 0; i < 150; i++) {
      lab.advance()
      const v = lab.worlds[0].state
      if (
        v.people.some((p) => p.work && p.job === 5) &&
        v.people.some((p) => p.cargo && p.at !== p.next)
      )
        break
    }
    assert.ok(lab.tick < 150)
    solo.advance(lab.tick)
    lab.split(100, true)
    assert.equal(lab.live.stats().worlds, 100)
    const saved = JSON.parse(JSON.stringify(lab.saved))
    for (const b of lab.worlds) assert.deepEqual(lab.live.snapshot(b.handle), saved)
    lab.pause(36, true)
    lab.release(99)
    lab.advance(32)
    solo.advance(32)
    const reference = solo.live.snapshot(solo.worlds[0].handle)
    lab.worlds.forEach((b, i) => {
      const actual = lab.live.snapshot(b.handle)
      if (i === 36) assert.deepEqual(actual.simulation, saved.simulation)
      else assert.deepEqual(actual, reference)
    })
    lab.pause(36, false)
    lab.advance()
    assert.equal(lab.worlds[36].tick, saved.clock.steps + 1)
  } finally {
    lab.close()
    solo.close()
  }
  assert.equal(lab.live.stats().worlds, 0)
})
test('one snapshot yields 100 live branches and the first different choice is reproducible', () => {
  const lab = new Laboratory(40),
    repeat = new Laboratory(40)
  try {
    lab.advance(39)
    assert.equal(lab.worlds.length, 1)
    lab.advance()
    assert.equal(lab.worlds.length, 100)
    const snapshot = lab.saved!
    assert.equal(snapshot.clock.steps, 40)
    for (const b of lab.worlds) assert.deepEqual(b.state, lab.worlds[0].state)
    lab.advance(80)
    for (const [i, b] of lab.worlds.entries()) {
      assert.equal(b.tick, 120)
      assert.equal(b.state.store.key, i + 1)
      assert.deepEqual(lab.read(i), b.state)
      audit(b.state)
    }
    const diff = firstDifference(lab.worlds[0], lab.worlds[1])!
    assert.ok(diff && diff.a.tick > 40)
    assert.equal(diff.a.who, diff.b.who)
    assert.deepEqual(diff.a.choices, diff.b.choices)
    assert.ok(diff.a.choices.length > 1)
    assert.ok(new Set(lab.worlds.map((b) => JSON.stringify(b.state.traffic))).size > 1)
    repeat.advance(120)
    assert.deepEqual(firstDifference(repeat.worlds[0], repeat.worlds[1]), diff)
    for (const i of [0, 1, 56, 99]) assert.deepEqual(lab.read(i), repeat.read(i))
    console.log({
      firstDifference: diff,
      roadLayouts: new Set(lab.worlds.map((b) => JSON.stringify(b.state.traffic.map((t) => t.mask < 0))))
        .size,
    })
  } finally {
    lab.close()
    repeat.close()
  }
})
