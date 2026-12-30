// All calls to calibrate() below use a scripted timestamp sequence. No new
// system-clock measurements or writes to the registered campaign.
import assert from 'node:assert/strict'
import test from 'node:test'
import { calibrate } from './environment.mjs'
import { plan, registered, data } from './schedule.mjs'
import { clockGuard } from '../../02/measurement/model.mjs'
import { journal } from './journal.mjs'
import { replay } from './replay.mjs'
import { clockStats, inspect } from './report.mjs'

const n = plan.environment.clockSamples
function withScriptedTime({ consecutive, empty }) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'performance')
  // Time in the API is milliseconds. Empty-pair gaps are intentionally long:
  // only the differences within each pair should be observed.
  let t = 1_000_000_000
  const stamps = [t]
  for (const step of consecutive) stamps.push((t += step))
  for (const duration of empty) stamps.push((t += 15000), (t += duration))
  let i = 0
  Object.defineProperty(globalThis, 'performance', {
    configurable: true,
    value: { now: () => stamps[i++] / 1e6 },
  })
  try {
    const record = calibrate()
    assert.equal(i, 1 + 3 * n)
    assert.equal(i, stamps.length)
    return record
  } finally {
    Object.defineProperty(globalThis, 'performance', original)
  }
}
const fixed = (x) => Array(n).fill(x)
test('preserve every integer nanosecond and position when replaying both stored probe arrays', () => {
  const expected = replay(journal(), registered(), data).host.clock
  const observed = withScriptedTime(expected)
  assert.deepEqual(observed, expected)
  assert.equal(clockGuard(observed), null)
  assert.equal(clockStats('node', 'consecutive', observed.consecutive).rank95, 7783)
})
test('the first 409 strict excesses fit, number 410 stops the host, including when all are at the front', () => {
  for (const name of ['consecutive', 'empty']) {
    const ok = { consecutive: fixed(250), empty: fixed(250) }
    ok[name].fill(251, 0, 409)
    assert.equal(clockGuard(withScriptedTime(ok)), 250)
    ok[name][409] = 251
    assert.equal(clockGuard(withScriptedTime(ok)), null)
  }
})
test('use positive steps and all empty intervals including zero, independent of their positions', () => {
  const probe = { consecutive: fixed(0), empty: fixed(0) }
  probe.consecutive.fill(42, 0, 127)
  assert.equal(clockGuard(withScriptedTime(probe)), null)
  probe.consecutive[n - 1] = 42
  assert.equal(clockGuard(withScriptedTime(probe)), 42)
  probe.consecutive.fill(5000, 0, 7)
  assert.equal(clockGuard(withScriptedTime(probe)), null)
})
test('a counter moving backwards or one coarse clock with a single fine tick cannot pass', () => {
  const invalid = { consecutive: fixed(42), empty: fixed(0) }
  invalid.consecutive[100] = -1
  assert.equal(clockGuard(withScriptedTime(invalid)), null)
  invalid.consecutive.fill(5000)
  invalid.consecutive[0] = 1
  assert.equal(clockGuard(withScriptedTime(invalid)), null)
})
test('a preflight stop has no product ratios, charged controls, partial blocks or available traces', () => {
  const { clock, segments, totals, ledger } = inspect()
  assert.deepEqual(
    clock.map((x) => x.p95_ns),
    [417, 167, 5000, 0],
  )
  for (const row of clock) {
    const parts = segments.filter((p) => p.host === row.host && p.probe === row.probe)
    assert.equal(parts.length, 8)
    assert.equal(
      parts.reduce((n, s) => n + s.over_ns_limit, 0),
      row.over_ns_limit,
    )
  }
  assert.equal(ledger.length, 9)
  assert(ledger.every((r) => r.added === 0 && r.retained === r.previous && r.admission === 'clock'))
  assert.equal(totals.total, 810)
  assert.equal(totals.nodeUnused + totals.webUnused, 524)
})
