// Reconcile completed 04 records with the previous session. Waiting for a device,
// compilation and the rejected trials are all charged against wall time.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { audit, counts } from './layers.mjs'
import { unpack } from '../../../../../../../packages/rendering/tools/offline/native-live-score.mjs'
const dir = dirname(fileURLToPath(import.meta.url))
const load = (name) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
const current = load('../usage')
const previous = load('previous')
const session = (Date.parse(current.recorded) - Date.parse(current.resumed)) / 1000
assert.equal(current.previousMinutes, previous.chargedMinutes)
assert.equal(current.sessionSeconds, session)
assert.equal(current.elapsedSeconds, previous.elapsedSeconds + session)
assert.equal(current.chargedMinutes, previous.chargedMinutes + Math.ceil(session / 60))
assert.equal(current.remainingMinutes, Math.max(0, previous.limitMinutes - current.chargedMinutes))
assert.equal(current.candidateLimit, previous.candidateLimit)
assert.equal(current.limitMinutes, previous.limitMinutes)
assert(current.candidates.length <= current.candidateLimit)
assert(current.chargedMinutes <= current.limitMinutes)
assert.equal(current.productionPaths, previous.productionPaths)
const archive = (key) => join(dir, key + '.json.gz')
let last = 'A',
  trials = 0,
  intervals = 0,
  conditions = 0,
  policies = 0,
  complete = 0
const jobs = []
for (const [i, c] of [{ id: 'A', ...current.live.baseline }, ...current.candidates].entries()) {
  const key = c.id
  if (i) {
    assert.equal(key, 'B' + i)
    assert(['accepted', 'rejected'].includes(c.status))
    assert.equal(c.base, last)
    if (c.status === 'accepted') last = key
    assert(c.reason.length > 0)
  }
  const score = load(key)
  const rows = unpack(archive(key))
  assert.equal(score.attempts, c.trials)
  assert.equal(score.observations, c.intervals)
  assert.equal(rows.length, c.trials)
  assert.equal(
    rows.reduce((total, r) => total + r.frames.length, 0),
    c.intervals,
  )
  trials += c.trials
  intervals += c.intervals
  const measured = Object.values(score.items)
  conditions += measured.length
  complete += measured.filter((r) => r.complete).length
  const layers = unpack(archive(key + '.layers'))
  const reference = unpack(archive('A.layers'))
  const { checked, presented, changes } = audit(layers, reference)
  counts(layers, c.status === 'accepted' ? reference : undefined)
  for (const probe of Object.values(layers)) {
    if (probe.mode === 'probe') assert.equal(probe.bundle, score.bundle)
  }
  if (i) {
    const images = changes.filter((change) => change[3] === 'canvas').length
    assert.equal(c.exactLayers, checked - (changes.length - images))
    assert.equal(c.exactCanvases, presented - images)
  }
  if (c.status === 'accepted') {
    assert.deepEqual(changes, [], key + ' changed the film')
    assert(
      measured.every((r) => !r.sameEnds.includes(false)),
      key + ' changed equal-time output',
    )
  }
  jobs.push(...rows, ...Object.values(layers))
  if (existsSync(archive(key + '.policies'))) {
    const controls = unpack(archive(key + '.policies'))
    jobs.push(...controls)
    policies += controls.length
  }
}
if (existsSync(archive('current'))) {
  const { layers, replay } = unpack(archive('current'))
  jobs.push(...Object.values(layers), ...replay)
  assert.equal(current.live.currentWebGPU.trials, replay.length)
  assert.equal(
    current.live.currentWebGPU.intervals,
    replay.reduce((sum, r) => sum + r.frames.length, 0),
  )
}
let end = Date.parse(current.resumed)
for (const job of jobs.sort((a, b) => Date.parse(a.started) - Date.parse(b.started))) {
  const start = Date.parse(job.started)
  assert(start + 2 >= end, 'GPU jobs overlap at ' + job.started)
  assert(job.durationMs > 0 && job.durationMs <= 90000)
  end = start + job.durationMs
}
assert(end <= Date.parse(current.recorded) + 1000)
const measured = { last, trials, intervals, conditions, complete, policies }
assert.deepEqual(measured, current.live.measured)
console.log(
  current.chargedMinutes,
  'charged minutes,',
  current.candidates.length,
  'candidates',
  measured,
)
