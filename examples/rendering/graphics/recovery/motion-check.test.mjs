import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { adaptive, auditMotion } from './motion-check.mjs'

const records = JSON.parse(
  gunzipSync(readFileSync('docs/features/graphics/v1/measurements/recovery/motion-webgpu.json.gz')),
)

test('moving towards a pixel exposes an error not seen in the initial reveal gate', () => {
  const r = auditMotion('webgpu', records)
  assert.deepEqual(r.patches.codes, [109, 191, 247, 36])
  assert.equal(r.shutter.moving, 120)
  for (const name of ['taa', 'up']) {
    const result = r.results[name]
    assert(result.registered && result.trailing && !result.front && !result.pass)
    assert.equal(r.edgeMetrics[name].covered.n, 5808)
    assert.equal(r.edgeMetrics[name].uncovered.n, 5832)
  }
})
test('delayed tickets, changed history, lost motion or an extra scale switch cannot pass', () => {
  for (const corrupt of [
    (r) => (r[13].reads[0] = 0),
    (r) => (r[40].delayed.reason = 'hold'),
    (r) => (r[18].points.peak[0] = 1),
    (r) => (r[24].ticket.level = 3),
    (r) => r[9].timing.submissions[0]++,
  ]) {
    const copy = structuredClone(records.pressure)
    corrupt(copy.data.rows)
    assert.throws(() => adaptive(copy))
  }
})
