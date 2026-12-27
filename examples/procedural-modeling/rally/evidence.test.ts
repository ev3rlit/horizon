import assert from 'node:assert/strict'
import test from 'node:test'
import { run } from './verify'
import { schedule, dimensions } from './shots'
import { summarize } from './evidence'
test('03 covers the fixed shots, the old material control and both complete detail paths once', () => {
  const jobs = schedule()
  assert.equal(new Set(jobs.map((j) => j.name)).size, jobs.length)
  assert.equal(jobs.filter((j) => j.control).length, 3)
  assert.equal(jobs.filter((j) => j.sweep !== undefined).length, 120)
  for (const full of [false, true])
    assert.deepEqual(
      jobs.filter((j) => j.full === full).map((j) => j.motion),
      Array.from({ length: 600 }, (_, i) => i),
    )
  for (const j of jobs)
    assert.deepEqual(
      dimensions(j),
      j.audit || j.sweep !== undefined || j.motion !== undefined ? [1920, 1080] : [3840, 2160],
    )
  const edits = jobs.filter((j) => j.audit)
  assert.deepEqual(
    edits.map((j) => j.name),
    ['resident', 'steer', 'center', 'paint', 'restore', 'preview', 'refined'],
  )
  assert.ok(edits.every((j) => j.shot === 'Bfront' && !j.style))
  assert.equal(jobs.filter((j) => /^Edoor-/.test(j.name)).length, 3)
})
test('Reject missing motion samples and an invalid device or extra arguments before any device call', async () => {
  assert.throws(() => summarize([]))
  await assert.rejects(run(['--functional', 'ignored', 'all']), /Expected/)
  await assert.rejects(run(['--prepare', 'ignored', 'overwrite']), /Expected/)
  await assert.rejects(run(['--measure', 'ignored', 'older']), /Wrong measurement build/)
})
