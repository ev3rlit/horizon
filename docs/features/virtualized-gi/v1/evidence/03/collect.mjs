// Re-derive the timing ledger from the immutable product rows, never from a screenshot or RAF.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import { unionLength } from '../../../../../../packages/rendering/src/device/shared/timing.ts'
import {
  playback,
  view as observation,
} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { travel } from '../../../../../../examples/rendering/spatial-scan/hybrid-travel.ts'

export const fixture = JSON.parse(
  readFileSync(
    new URL('../../../../rendering/precomputed-lighting/fixtures/02/observations.json', import.meta.url),
  ),
)
export const policies = Object.freeze({ A: 'direct', B: 'hybrid', V: 'virtual' })
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const roles = new Map(Object.entries(policies).map(([k, v]) => [v, k]))
const Hz = 3000000
const budget = 128 * 2 ** 20
const background =
  /^(probes\.|lighting\.(filter|partial|reduce|publish|hitPartial|hitReduce|hitPublish|collectReceivers|readReceivers))/
const p95 = (xs) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]
const natural = (n) => Number.isSafeInteger(n) && n >= 0
const id = (value) => typeof value === 'string' && value.length > 0

function timer(sample) {
  if (!sample || sample.gpu === null) return { mainMs: null, updateMs: null }
  const measured = sample.passes.filter((p) => p.milliseconds !== null)
  for (const { begin, end } of measured)
    assert(Number.isFinite(begin) && Number.isFinite(end) && end >= begin, 'timer.order')
  const cost = (items) => (items.length ? unionLength(items) : null)
  return {
    mainMs: cost(measured.filter((p) => !background.test(p.label))),
    updateMs: cost(measured.filter((p) => background.test(p.label))),
  }
}

function events(rows, start) {
  const result = {}
  const fields = {
    submitted: () => true,
    planned: (s) => s.pipeline === 'virtual',
    selected: (s) => !!s.virtual?.selection,
    collected: (s) => s.steps?.includes('lighting.collectReceivers'),
    demanded: (s) => s.demanded > 0,
    admitted: (s) => s.admitted > 0,
    completed: (s) => s.virtual?.completed > 0,
    published: (s) => s.published > 0,
    bound: (s) => s.support > 0,
  }
  for (const [name, check] of Object.entries(fields)) {
    const hits = rows.filter((r) => check(r.stats))
    result[name] = {
      frames: hits.length,
      first: hits.length ? { submit: hits[0].stats.submitted, ms: hits[0].submit - start } : null,
    }
  }
  return result
}

export function collect({
  run,
  build,
  host,
  api,
  trial,
  view,
  requested,
  mode,
  adapter: device,
  raw,
  input,
}) {
  const target = fixture.views.find((v) => v.id === view)
  assert(
    [run, build, device].every(id) &&
      ['editor', 'standalone'].includes(host) &&
      ['webgpu', 'webgl2'].includes(api) &&
      [1, 2, 3].includes(trial) &&
      target &&
      Object.hasOwn(policies, requested) &&
      mode === 'timing',
    'scope',
  )
  assert.equal(input, hash(JSON.stringify(target)), 'input.digest')
  assert.deepEqual([raw.observation, raw.api, raw.size, raw.status], [view, api, target.size, 'done'])
  const summary = metrics.measure(raw, fixture.segments)
  const transition = metrics.validatePolicy(raw.rows, policies[requested])
  const epoch = raw.rows[0].stats.epoch
  const full = raw.frames === fixture.frames
  const { frames } = raw
  const play = playback(observation(view))
  const timers = new Map()
  for (const {
    stats: { timing },
  } of raw.rows) {
    if (!timing || !natural(timing.submission) || timing.deviceGeneration !== epoch) continue
    if (timers.has(timing.submission))
      assert.deepEqual(timers.get(timing.submission), timing, 'timer.conflict')
    timers.set(timing.submission, timing)
  }
  let previous = -1
  const phases = fixture.segments.map((phase, index) => {
    const header = {
      schema: 1,
      run,
      device,
      build,
      host,
      api,
      trial,
      view,
      phase,
      requested,
      mode,
      clockHz: Hz,
      epoch,
    }
    const edit = Number(phase === 'edit')
    const trajectory = createHash('sha256')
    const rows = raw.rows.slice(index * frames, (index + 1) * frames).map((r, i) => {
      const { stats: s, completion } = r
      const frame = play(phase, i)
      assert.deepEqual(
        [r.viewKey, r.sourceKey, r.time],
        [frame.viewKey, target.source[edit], i / 60],
        'input',
      )
      trajectory.update(JSON.stringify([i, r.time, r.sourceKey, r.viewKey]) + '\n')
      assert(
        natural(s.epoch) && s.epoch === epoch && natural(s.submitted) && s.submitted > previous,
        'receipt.order',
      )
      assert.deepEqual(completion, { submission: s.submitted, epoch }, 'receipt.completion')
      previous = s.submitted
      assert(id(s.plan) && s.policy === s.pipeline && roles.has(s.pipeline), 'pipeline')
      if (s.policy === 'virtual' && !s.pendingSelection) {
        // Demand is budgeted independently of the visible surface pass.
        assert.equal(
          s.steps.includes('lighting.collectReceivers'),
          s.steps.includes('lighting.readReceivers'),
          'receiver.collection',
        )
      }
      const bytes = s.virtual?.peakBytes ?? (s.policy === 'direct' ? 0 : (s.peakBytes ?? null))
      assert(bytes === null || natural(bytes), 'memory')
      return {
        i,
        time: r.time,
        travel: travel[i],
        source: r.sourceKey,
        viewKey: r.viewKey,
        path: target.motion[edit],
        epoch,
        native: true,
        grids: r.grids,
        accepted: true,
        submit: s.submitted,
        done: completion.submission,
        doneTick: Math.round(r.done * (Hz / 1000)),
        present: null,
        pathUsed: s.pendingSelection ? null : roles.get(s.policy),
        pipeline: roles.get(s.pipeline),
        reason: s.pendingSelection ? 'pending-selection' : s.preparing ? 'preparing' : null,
        selection: s.virtual?.selection ?? null,
        receiverPass: s.proof?.receiverPass ?? null,
        resolvePass: s.proof?.resolvePass ?? null,
        passSubmit: s.proof?.passSubmit ?? null,
        ...timer(timers.get(s.submitted)),
        bytes,
      }
    })
    const digest = trajectory.digest('hex')
    if (full) assert.equal(digest, target.motion[edit], 'input.motion')
    const gaps = rows.slice(1).map((r, i) => r.doneTick - rows[i].doneTick)
    const cost = (key, limit) =>
      !full
        ? 'smoke'
        : rows.some((r) => r[key] === null)
          ? 'unknown'
          : p95(rows.map((r) => r[key])) <= limit
    const completion = !full
      ? 'smoke'
      : gaps.every((x) => x > 0) &&
        rows.at(-1).doneTick - rows[0].doneTick <= 719 * 50000 &&
        p95(gaps) <= 50000
    return {
      header,
      rows,
      digest,
      completion,
      display: 'display.unknown',
      main: cost('mainMs', 12),
      update: cost('updateMs', 2),
      withinRecordedBytes: rows.some((r) => r.bytes === null)
        ? 'unknown'
        : Math.max(...rows.map((r) => r.bytes)) <= budget,
    }
  })
  const pending = raw.rows.filter((r) => r.stats.pendingSelection).length
  return {
    full,
    phases,
    transition,
    summary,
    events: events(raw.rows, raw.start),
    pending,
    strictPolicy: pending ? 'unselected-startup' : 'verified',
    clock: 'performance.now() milliseconds, nearest 3 MHz tick',
    memory: 'Recorded runtime cache and residency. A physical allocation audit is separate.',
  }
}
