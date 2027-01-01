import assert from 'node:assert/strict'
import test from 'node:test'
import { decide, compareC } from './score.mjs'
import { verifyFixtures } from './protocol.mjs'
import { readFileSync } from 'node:fs'

const metric = (median, tail, runs = Array(5).fill(median)) => ({
  p95: { median, runs },
  p99: { median: tail },
})

test('04C unchanged clocks, adapters and input allowlist are fixed before candidate runs', () => {
  const read = (p) =>
    JSON.parse(readFileSync('docs/features/virtualized-field/evidence/04/' + p + '.json', 'utf8'))
  const base = read('c1').fixtures
  const actual = { ...base }
  for (const [file, [, sha]] of Object.entries(read('protocol'))) actual[file] = sha
  verifyFixtures('c2', base, actual)
  assert.throws(() => verifyFixtures('c1', base, actual))
  for (const key in actual)
    assert.throws(() => verifyFixtures('c2', base, { ...actual, [key]: '0'.repeat(64) }))
})
test('04C keeps both reference gates and makes 8 ms and four strict wins mandatory', () => {
  const make = (series, changes = {}) => ({
    series,
    issues: [],
    metrics: Object.fromEntries(
      Object.entries({
        cpu: 16.67,
        worker: 16.67,
        transport: 8,
        webgpu: 16.67,
        webgl2: 33.34,
        particles: 16.67,
      }).map(([key, budget]) => [key, { budget, ...(changes[key] ?? metric(6, 8)) }]),
    ),
  })
  const base = make('base', { transport: metric(30, 35) }),
    c1 = make('c1', { transport: metric(16, 20) })
  const check = (changes) => compareC(base, c1, make('c2', changes)).pass
  assert.ok(check({ transport: metric(8, 9, [7, 8, 8, 9, 16]) }))
  assert.equal(check({ transport: metric(8.001, 9) }), false)
  assert.equal(check({ transport: metric(8, 9, [7, 8, 8, 16, 16]) }), false)
  assert.equal(check({ transport: metric(7, 21.01) }), false)
  assert.equal(check({ webgl2: metric(6.31, 8) }), false)
  assert.equal(check({ particles: metric(6, 8.41) }), false)
})
test('04B applies the absolute or relative bound and requires four strict wins', () => {
  const cpu = metric(30, 40)
  assert.equal(decide('cpu', cpu, metric(24, 42, [20, 24, 24, 29, 30])).pass, true)
  assert.equal(decide('cpu', cpu, metric(24, 41, [20, 24, 24, 30, 31])).pass, false)
  assert.equal(decide('cpu', cpu, metric(24.0001, 40)).pass, false)
  assert.equal(decide('worker', metric(17, 20), metric(16.67, 21)).pass, true)
  assert.equal(decide('transport', metric(9, 10), metric(8.01, 10)).pass, false)
  assert.equal(decide('transport', metric(9, 10), metric(8, 10.5001)).pass, false)
})
test('04B limits already passing and mandatory paths independently', () => {
  assert.equal(decide('cpu', metric(16.6, 20), metric(16.68, 20)).pass, false)
  for (const path of ['webgpu', 'webgl2', 'particles']) {
    assert.equal(decide(path, metric(10, 11), metric(10.5, 11)).pass, true)
    assert.equal(decide(path, metric(10, 11), metric(10.501, 11)).pass, false)
    assert.equal(decide(path, metric(10, 11), metric(9, 11.56)).pass, false)
    assert.equal(decide(path, metric(50, 60), metric(35, 50)).pass, false)
  }
})
