import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as cpu from 'everlight-engine/cpu/node'
import * as field from 'everlight-engine/field'
function take<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
test('A4.2 actual two-slot execution, displaced completion and a failed row group retain CPU order', async () => {
  const pool = cpu.nodeCpuPool(2, new URL('./disordered-worker.ts', import.meta.url))
  const session = take(field.partition(pool, 2, 32768))
  const initial = Float64Array.from({ length: 32768 }, (_, i) => (i % 31) / 100)
  try {
    for (const rev of [1, 2, 3]) {
      const input = initial.slice()
      const task = session.step(input, 32, 0.05, rev)
      input.fill(0)
      const got = take(await task)
      assert.equal(got.revision, rev)
      assert.equal(got.fallbacks, rev === 2 ? 1 : 0)
      assert.equal(got.workers, rev === 2 ? 1 : 2)
      assert.deepEqual(got.output, take(field.periodicX(initial, 32, 0.05)))
      assert.ok(got.transferBytes > initial.byteLength)
      assert.ok(got.transferBytes < 4 * 1024 * 1024)
    }
  } finally {
    await session.close()
    await pool.close()
  }
  assert.equal((await session.step(initial, 32, 0.05, 4)).ok, false)
})
test('A4.6 bounded explicit population and logical distribution have distinct capacities', () => {
  const { scale } = JSON.parse(
    readFileSync('docs/features/virtualized-field/acceptance.cases.json', 'utf8'),
  )
  for (const [i, n] of scale.population.entries()) {
    const d = take(field.distribution(n, scale.representatives))
    let sum = 0
    for (let j = 0; j < d.representatives; j++) {
      assert.equal(d.weight(j), scale.expectedWeight[i])
      sum += d.weight(j)
    }
    assert.equal(sum, n)
    const budget = 128 * 2 ** 20
    const planned = field.particleStorage(n, budget)
    if (!planned.ok) {
      assert.ok(2 * scale.expectedSingleBytes[i] > budget)
      assert.equal(planned.error.code, 'field.capacity')
      continue
    }
    assert.equal(planned.value.singleBytes, scale.expectedSingleBytes[i])
    const state = new Float32Array(n * 8),
      next = new Float32Array(n * 8)
    for (let k = 0; k < n; k++) {
      state[8 * k] = 0.25
      state[8 * k + 3] = 1
      state[8 * k + 4] = -1
    }
    take(field.moveParticles(state, next, 1, 0.5))
    assert.equal(state[0], 0.25)
    assert.equal(next[8 * (n - 1)], 0.75)
    assert.equal(next[8 * (n - 1) + 3], 1)
  }
  const unequal = take(field.distribution(5, 2))
  assert.deepEqual([unequal.weight(0), unequal.weight(1)], [3, 2])
})
test('A4.2 oversized worker message falls back before transmission', async () => {
  const pool = cpu.nodeCpuPool(1, new URL('./worker.ts', import.meta.url))
  const session = take(field.partition(pool, 1, 1048576))
  try {
    const r = take(await session.step(new Float64Array(1048576), 32, 0.05, 0))
    assert.equal(r.workers, 0)
    assert.equal(r.fallbacks, 1)
    assert.equal(r.transferBytes, 0)
  } finally {
    await session.close()
    await pool.close()
  }
})
