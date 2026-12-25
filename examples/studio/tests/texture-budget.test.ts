import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TextureBudget, mipBytes, parseWorld, worldSchema } from '../../../packages/engine/src/index'
import { matterhornPass } from '../host/matterhorn-rocks'
import { scanBudget, type ScanDemand } from '../../../src/three/virtual/scan-budget'
import { scanResidency } from '../../../src/three/virtual/scan-residency'
const MiB = 2 ** 20
const item = (key: string, visible: number, bytes = 10, predicted = 0) => ({
  key,
  bytes,
  visible,
  predicted,
})

test('Charge non-square mip chains, reject invalid budgets, inconsistent aliases and unsafe values', () => {
  assert.equal(mipBytes(5, 2, 1), 13)
  assert.equal(mipBytes(256), 349524)
  assert.equal(mipBytes(1), 4)
  for (const v of [-1, 0, Infinity, 0.5, NaN, Number.MAX_SAFE_INTEGER]) assert.throws(() => mipBytes(v))
  assert.throws(() => new TextureBudget(10, 11))
  const ledger = new TextureBudget(10)
  assert.throws(() => ledger.plan([item('a', 1), item('a', 1, 11)]))
  assert.throws(() => ledger.plan([item('a', NaN)]))
  assert.equal(ledger.stats.reserved, 0)
})

test('Coalesce instances and views, prefer visible demand to forecasts and resist small priority reversals', () => {
  const ledger = new TextureBudget(25, 5)
  const request = [item('a', 2), item('b', 1), item('a', 3), item('c', 0, 10, 9999), item('d', 100, 24)]
  assert.deepEqual([...ledger.plan(request).admitted], ['a', 'b'])
  assert.equal(ledger.stats.reserved, 25)
  assert.equal(ledger.plan([item('a', 2), item('b', 1), item('c', 1.1)]).denied, 1)
  const p = ledger.plan([item('a', 2), item('b', 1), item('c', 1.2)])
  assert.equal(p.waiting, 1)
  assert.deepEqual(p.retire, ['b'])
  assert.deepEqual([...p.admitted], ['a'])
  ledger.release('b')
  ledger.release('b')
  assert.deepEqual([...ledger.plan([item('a', 2), item('c', 1.2)]).admitted], ['a', 'c'])
  assert.equal(ledger.stats.peak, 25)
})

test('512 distinct material sets compete over 600 frames with delayed release', () => {
  const ledger = new TextureBudget(96 * MiB, 8 * MiB)
  const live = new Map<string, number>()
  const seen = new Set<string>()
  for (let t = 0; t < 600; t++) {
    const demands = Array.from({ length: 512 }, (_, i) =>
      item('map' + i, 512 - ((i - t + 1024) % 512), (1 + (i % 7)) * MiB),
    )
    const plan = ledger.plan(demands)
    for (const key of plan.admitted) {
      live.set(key, demands[Number(key.slice(3))].bytes)
      seen.add(key)
    }
    assert.equal(
      [...live.values()].reduce((a, b) => a + b, 8 * MiB),
      ledger.stats.reserved,
    )
    assert.ok(ledger.stats.reserved <= 96 * MiB)
    if (t % 3 === 2)
      for (const key of plan.retire) {
        live.delete(key)
        ledger.release(key)
      }
  }
  assert.equal(seen.size, 512)
  for (const key of ledger.plan([]).retire) ledger.release(key)
  assert.equal(ledger.stats.reserved, 8 * MiB)
})

test('The renderer defers an upgrade until the previous fade releases its last high map', async () => {
  const budget = scanBudget(12, 2 * MiB, () => {})
  let live = 0
  const make = (key: string, priority: number): ScanDemand => ({
    key,
    priority,
    tier: 'original',
    fallback: 'far',
    bytes: 10 * MiB,
    stream: scanResidency(
      (set) => {
        if (set === 'original') assert.equal(++live, 1)
        return {
          value: set,
          ready: Promise.resolve(),
          dispose() {
            if (set === 'original') live--
          },
        }
      },
      () => {},
      () => {},
      true,
    ),
  })
  const a = make('a', 2),
    b = make('b', 1)
  const tick = async (ms: number) => {
    budget.update([a, b], ms, false)
    await Promise.all([a.stream.idle(), b.stream.idle()])
    assert.ok(budget.stats.reserved <= budget.stats.limit)
  }
  await tick(0)
  await tick(20)
  assert.equal(a.stream.stats.tier, 'original')
  assert.equal(b.stream.stats.tier, 'far')
  b.priority = 4
  await tick(40)
  await tick(60)
  await tick(150)
  assert.equal(a.stream.stats.weight, 0.5)
  assert.equal(budget.stats.waiting, 1)
  assert.equal(live, 1)
  await tick(240)
  await tick(260)
  await tick(280)
  await tick(460)
  assert.equal(b.stream.stats.tier, 'original')
  assert.equal(budget.stats.waiting, 0)
  a.tier = b.tier = 'off'
  await tick(480)
  assert.equal(live, 0)
  assert.equal(budget.stats.reserved, 2 * MiB)
})

test('World documents configure the shared budget and reject unsupported or undersized policies', () => {
  const alpine = readFileSync('examples/studio/worlds/09-matterhorn.json', 'utf8')
  const w = parseWorld(matterhornPass(alpine, 'virtual', false, 'predictive'))
  const v = w.render.virtualGeometry!
  assert.equal(v.textureBudgetMiB, 256)
  v.textureBudgetMiB = 29
  assert.equal(worldSchema.safeParse(w).success, false)
  v.textureBudgetMiB = 32
  assert.equal(worldSchema.safeParse(w).success, true)
  v.scans!.multiscale = true
  assert.equal(worldSchema.safeParse(w).success, false)
  const coast = parseWorld(readFileSync('examples/studio/worlds/10-brimvik.json', 'utf8'))
  assert.equal(coast.render.virtualGeometry?.textureBudgetMiB, 136)
  coast.render.virtualGeometry!.textureBudgetMiB = 5
  assert.equal(worldSchema.safeParse(coast).success, false)
})

test('A failed fallback keeps the last usable map without blocking export forever', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const budget = scanBudget(12, 2 * MiB, () => {})
  const make = (key: string, priority: number): ScanDemand => ({
    key,
    priority,
    tier: 'original',
    fallback: 'far',
    bytes: 10 * MiB,
    stream: scanResidency(
      (set) => ({
        value: set,
        ready: key === 'a' && set === 'base' ? Promise.reject(Error('missing')) : Promise.resolve(),
        dispose() {},
      }),
      () => {},
      () => {},
      true,
    ),
  })
  const a = make('a', 2),
    b = make('b', 1)
  for (let step = 0; step < 4; step++) {
    if (step === 2) b.priority = 4
    budget.update([a, b], step * 20, true)
    await Promise.all([a.stream.idle(), b.stream.idle()])
  }
  assert.equal(a.stream.stats.failed, true)
  assert.equal(a.stream.stats.tier, 'original')
  assert.equal(b.stream.stats.tier, 'far')
  assert.equal(budget.stats.waiting, 0)
  assert.equal(budget.stats.reserved, 12 * MiB)
  a.stream.dispose()
  b.stream.dispose()
})
