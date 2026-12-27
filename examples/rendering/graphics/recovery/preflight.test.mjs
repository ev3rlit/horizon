import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { preflight } from './preflight.mjs'
const records = JSON.parse(
  gunzipSync(readFileSync('docs/features/graphics/v1/measurements/recovery/preflight.json.gz')),
)

test('both small sizes cover the same ten builds as the 720p path', async () => {
  const s = await preflight(records)
  assert.deepEqual([s[90].count, s[180].count], [321018, 329025])
  assert.deepEqual([s[90].contacts, s[180].contacts], [268779, 271112])
  for (const row of Object.values(s)) {
    assert.equal(row.frames, 2400)
    assert(row.max <= 0.001)
  }
})
test('missing records, a changed ray or out-of-order small runs invalidate a prerequisite', async () => {
  const [a, b] = records
  const ordered = [{ ...a, sessions: a.sessions.slice() }, b]
  await assert.rejects(preflight([{ ...a, sessions: a.sessions.slice(1) }, b]))
  await assert.rejects(preflight([{ ...a, mask: a.mask + ' ' }, b]))
  ordered[0].sessions[0] = { ...a.sessions[0], started: b.sessions[0].started }
  await assert.rejects(preflight(ordered), /size order/)
})
