import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { compileMetrics, counter, increment } from '../packages/engine/src/metrics/index.ts'

// The same deterministic input grows a five-second window and then expires
// every sample individually. Check the result separately from wall timing.
const plan = compileMetrics({
  version: 1,
  clock: 'simulation',
  scope: 'encounter',
  instruments: [counter('damage', { labels: ['weapon'], retention: 6, maxSamples: 20000 })],
  views: [
    { id: 'dps', metric: 'damage', op: 'rate', window: 5 },
    { id: 'sword', metric: 'damage', labels: { weapon: 'sword' }, op: 'increase', window: 5 },
    { id: 'previous', metric: 'damage', op: 'sum', window: 5, offset: 1 },
  ],
})
function run(n) {
  const s = plan.create('fight')
  const commands = Array.from({ length: n }, (_, i) => [
    increment('damage', { weapon: i % 2 ? 'sword' : 'bow' }, 10),
  ])
  const start = performance.now()
  for (let i = 0; i < n; i++) s.commit(i * 200, commands[i])
  const finish = performance.now()
  assert.equal(s.read('dps'), n * 2)
  assert.equal(s.read('sword'), Math.floor(n / 2) * 10)
  const seek = performance.now()
  s.advanceToTick(10e6)
  const end = performance.now()
  assert.deepEqual(s.values, { dps: 0, sword: 0, previous: 0 })
  assert.equal(s.nextTick, null)
  assert.equal(s.history('damage').length, 0)
  s.dispose()
  return { writeMs: finish - start, expireMs: end - seek }
}
function median(rows, key) {
  return +rows
    .map((row) => row[key])
    .sort((a, b) => a - b)
    [Math.floor(rows.length / 2)].toFixed(2)
}
console.log(process.version, process.arch, cpus()[0].model)
for (let i = 0; i < 3; i++) run(200)
for (const n of [1000, 4000, 16000]) {
  const rows = Array.from({ length: 5 }, () => run(n))
  console.log({
    samples: n,
    passes: rows.length,
    medianWriteMs: median(rows, 'writeMs'),
    medianExpireMs: median(rows, 'expireMs'),
  })
}
