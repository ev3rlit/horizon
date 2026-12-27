// Synthetic 02 counterexamples for the future 04 ledger.
// No device is opened. A non-successful reservation still consumes its slot.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const rule = read('limits.json')
const datum = read('datum.json')
const ms = Object.keys(rule.maxP95Ms)
const batch = rule.rounds * rule.backends.length
function makeBatch() {
  return Array.from({ length: batch }, (_, index) => ({
    slot: index + 1,
    api: rule.backends[index % rule.backends.length],
    status: 'complete',
    quality: true,
    peak: rule.maxVehicleBytes,
    created: 0,
    geometryBytes: 0,
    times: Object.fromEntries(ms.map((key) => [key, Array(rule.samples[key]).fill(rule.maxP95Ms[key])])),
  }))
}
// The ledger's reserved order is webgl2, webgpu, three times per build.
function outcome(rows) {
  if (rows.length > rule.maxAttempts) return 'exhausted'
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.slot !== i + 1 || row.api !== rule.backends[i % 2] || row.status !== 'complete')
      return 'incomplete'
    if (
      !row.quality ||
      !Number.isSafeInteger(row.peak) ||
      row.peak < 0 ||
      row.peak > rule.maxVehicleBytes ||
      row.created !== 0 ||
      row.geometryBytes !== 0
    )
      return 'reject'
    for (const key of ms) {
      const t = row.times[key]
      if (t.length !== rule.samples[key] || Array.from(t).some((n) => !Number.isFinite(n) || n < 0))
        return 'incomplete'
    }
  }
  if (!rows.length || rows.length % batch) return 'incomplete'
  for (const api of rule.backends)
    for (const key of ms) {
      const p95 = rows
        .slice(-batch)
        .filter((r) => r.api === api)
        .map((r) => {
          const t = r.times[key].toSorted((a, b) => a - b)
          return t[Math.ceil(0.95 * t.length) - 1]
        })
        .sort((a, b) => a - b)
      if (p95[1] > rule.maxP95Ms[key]) return rows.length === rule.maxAttempts ? 'exhausted' : 'improve'
    }
  return 'pass'
}
test('The schedule has one baseline and at most two complete paired changes', () => {
  assert.equal(batch, 6)
  assert.equal(rule.maxAttempts, batch * (1 + rule.maxCandidates))
  assert.equal(rule.samples.frameMs, datum.motion.frames)
  assert.equal(rule.samples.reference, rule.samples.automatic)
  assert.equal(rule.samples.automatic, datum.motion.frames)
  assert.equal(rule.editMm, datum.edits.flaredDelta)
  assert.equal(rule.steerRad, datum.edits.steerRad)
  assert.deepEqual(rule.screen.still, [datum.camera.width, datum.camera.height])
  assert.equal(outcome(makeBatch()), 'pass')
})
test('A reservation cannot be hidden, replaced or re-numbered', () => {
  const rows = makeBatch()
  rows[2].status = 'device-lost'
  assert.equal(outcome(rows), 'incomplete')
  assert.equal(
    outcome([...rows.slice(0, 2), ...rows.slice(3), { ...rows[2], slot: 7, status: 'complete' }]),
    'incomplete',
  )
  for (const key of ms) {
    const partial = makeBatch()
    partial[3].times[key].pop()
    assert.equal(outcome(partial), 'incomplete')
  }
})
test('One backend can fail the median, the limit does not reset, and a valid correction stops early', () => {
  const fail = makeBatch()
  for (const i of [1, 3]) fail[i].times.frameMs.fill(21, 0, 31)
  assert.equal(outcome(fail), 'improve')
  const next = (rows, start) => rows.map((x, i) => ({ ...x, slot: i + start + 1 }))
  assert.equal(outcome(fail.concat(next(makeBatch(), 6))), 'pass')
  const used = fail.concat(next(fail, 6), next(fail, 12))
  assert.equal(outcome(used), 'exhausted')
  assert.equal(outcome([...used, ...next(makeBatch(), 18)]), 'exhausted')
})
test('Accuracy, resource and geometry regressions reject even a fast build', () => {
  for (const change of [
    { quality: false },
    { created: 1 },
    { geometryBytes: 4 },
    { peak: rule.maxVehicleBytes + 1 },
  ]) {
    const rows = makeBatch()
    Object.assign(rows[5], change)
    assert.equal(outcome(rows), 'reject')
  }
})
