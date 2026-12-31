// Verify the frozen diagnostic sweep independently of moving or throughput tests.
// The flag texture reduces all native pixels. Positive support is not convergence.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const [bundle, baseline, trial, scores] = process.argv.slice(2)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const build = sha(readFileSync(join(bundle, 'replay.js')))
const { views } = JSON.parse(
  readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url)),
)
const rows = []
for (const { id, source, stillView, size } of views) {
  for (const api of ['webgl2', 'webgpu']) {
    const file = [id, api, 'B', 'still', '720.json.gz'].join('-')
    const base = readFileSync(join(baseline, file))
    const raw = readFileSync(join(trial, file))
    const prior = JSON.parse(gunzipSync(base))
    const doc = JSON.parse(gunzipSync(raw))
    const score = JSON.parse(readFileSync(join(scores, api, id + '.json')))
    const { visible, mismatchesB } = score.coverage
    assert.equal(doc.build, build)
    assert.deepEqual([score.api, score.observation], [api, id])
    for (const d of [prior, doc]) {
      assert.deepEqual(
        [d.id, d.api, d.role, d.part, d.size, d.length, d.errors],
        [id, api, 'B', 'still', size, 720, []],
      )
      assert(d.rows.length <= d.length && d.rows.at(-1).completed >= 2500)
    }
    const constant = (r) => [r.mask, r.emit, r.visible, r.controlled]
    const fixed = constant(prior.rows[0])
    assert(visible > 0 && Math.abs(fixed[2] - visible) <= mismatchesB)
    for (const [i, r] of doc.rows.entries()) {
      assert.deepEqual(
        [r.i, r.name, r.viewKey, r.sourceKey, r.invalid, r.stale],
        [i, 'still', stillView[0], source[0], 0, 0],
      )
      assert.deepEqual(constant(r), fixed)
      assert(r.completed > (doc.rows[i - 1]?.completed ?? 0))
      assert(r.covered >= 0 && r.covered <= r.nonzero && r.nonzero <= r.visible)
    }
    const before = doc.rows.filter((r) => r.completed <= 2000)
    const later = doc.rows.slice(before.length)
    const floor = (r) => Math.max(0, r.covered - mismatchesB) / visible
    const ceiling = (r) => Math.min(1, r.covered / visible)
    const ages = before.flatMap((r) => r.ages).sort((a, b) => a - b)
    const first = before.find((r) => floor(r) >= 0.9)
    rows.push({
      id,
      api,
      size,
      build,
      baseline: sha(base),
      receipt: sha(raw),
      frames: doc.rows.length,
      within: before.length,
      visible,
      mismatchesB,
      rasterVisible: fixed[2],
      firstBoundMs: doc.rows.find((r) => r.support > 0)?.completed ?? null,
      supportAtDeadline: before.at(-1)?.support ?? null,
      positiveAtDeadline: before.at(-1)?.nonzero ?? null,
      peakPositiveRatio: before.length ? Math.max(...before.map((r) => r.nonzero / r.visible)) : null,
      maxByDeadline: before.length ? Math.max(...before.map(ceiling)) : null,
      firstConfirmedMs: first?.completed ?? null,
      floorAfter: Math.min(...later.map(floor)),
      ageP95: ages.length ? ages[Math.ceil(ages.length * 0.95) - 1] : null,
    })
  }
}
assert.equal(rows.length, 10)
console.log(JSON.stringify({ schema: 'lighting.04.still', build, rows }, null, 2))
