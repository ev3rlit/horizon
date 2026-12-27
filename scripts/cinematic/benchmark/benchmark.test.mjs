/** Negative controls for the offline reader. No generated timings enter a benchmark. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compositorTrace } from './trace.mjs'
import { timer } from './decode.mjs'
import { aggregate } from './review.mjs'
import { order, sources } from './archive.mjs'
import { optics } from './optics.mjs'
import { difference, region } from './colors.mjs'
import { budget, requests } from '../verify-measure.ts'

function fixture(seq = 0, base = 1000) {
  const sample = {
    clock: { seq, requested: (base + 100) / 1000, submitted: (base + 400) / 1000 },
    marked: (base + 500) / 1000,
  }
  const mark = (prefix, ts, tts) => ({
    pid: 1,
    tid: 2,
    ph: 'I',
    name: 'cin' + prefix + seq,
    ts: base + ts,
    tts,
    args: { data: { startTime: (base + ts) / 1000 } },
  })
  const async = (name, ph, ts, args = {}) => ({
    pid: 1,
    tid: 3,
    ph,
    name,
    ts: base + ts,
    args,
    id2: { local: '0xa' },
  })
  const slice = 'SubmitCompositorFrameToPresentationCompositorFrame'
  const events = [
    async('PipelineReporter', 'b', -100, {
      frame_reporter: {
        frame_sequence: 27 + seq,
        state: 'STATE_PRESENTED_ALL',
        has_missing_content: false,
        checkerboarded_needs_record: false,
        checkerboarded_needs_raster: false,
      },
    }),
    {
      pid: 1,
      tid: 2,
      ph: 'X',
      name: 'ProxyMain::BeginMainFrame',
      ts: base,
      dur: 580,
      args: { begin_frame_id: 27 + seq },
    },
    mark('B', 100, 20),
    mark('S', 400, 270),
    mark('E', 500, 315),
    async(slice, 'b', 600),
    async(slice, 'e', 2000),
    async('PipelineReporter', 'e', 2000),
    { pid: 5, tid: 7, ph: 'I', name: 'Display::FrameDisplayed', ts: base + 2000 },
  ]
  return { events, sample }
}
test('presentation requires a complete scoped compositor chain, even with a matching DrawFrame', () => {
  const { events, sample } = fixture()
  const draw = { name: 'DrawFrame', args: { frameSeqId: 27 }, pid: 1, ph: 'I', ts: 1600 }
  const full = compositorTrace({ events: [draw, ...events] })(sample)
  assert.equal(full.stamp, 3)
  assert.equal(full.cpu.execMs, 0.25)
  assert.equal(full.cpu.traceUs, 300)
  assert.equal(full.compositorSubmitted, 1.6)
  assert.equal(full.compositorMs, 1.4)
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    const trace = [draw, ...events.filter((_, k) => k !== index)]
    assert.equal(compositorTrace({ events: trace })(sample).proof, undefined, 'removed event ' + index)
  }
})
test('ids reused on a later frame cannot repair a missing presentation or join another thread', () => {
  const first = fixture(),
    later = fixture(1, 12000)
  first.events[6].tid = 4
  const identify = compositorTrace({ events: [...later.events, ...first.events] })
  assert.equal(identify(first.sample).reason, 'feedback')
  assert.equal(identify(later.sample).stamp, 14)
  assert.equal(identify(later.sample).sameDraw, false)
})
test('reject incomplete pixels, the wrong process, duplicate reports and unrelated marker times', () => {
  for (const damage of [
    (events) => (events[0].args.frame_reporter.has_missing_content = true),
    (events) => (events[0].args.frame_reporter.state = 'STATE_DROPPED'),
    (events) => (events[0].pid = 3),
    (events) => events.push(events[0]),
    (events) => (events[4].args.data.startTime += 0.1),
    (events) => (events[2].tid = 3),
    (events) => (events[8].ts += 1),
    (events) => (events[5].ts -= 500),
    (events) => events.push(events[3]),
  ]) {
    const { events, sample } = fixture()
    damage(events)
    assert.equal(compositorTrace({ events })(sample).proof, undefined)
  }
})
function clock() {
  const pass = (begin, end) => ({ label: 'present', milliseconds: end - begin, begin, end })
  return {
    logical: [7, 8],
    key: 7,
    submitted: 10,
    completed: 15,
    resolved: 16,
    presents: 2,
    flushes: 1,
    timing: { frame: 7, gpu: 5, passes: [pass(0, 3), pass(2, 5)] },
  }
}
test('paired WebGPU uses one physical submission, unique logical views, a union and both presents', () => {
  assert.deepEqual(timer(clock(), 'webgpu', 2, 1), {
    ms: 5,
    intervals: [
      [0, 3],
      [2, 5],
    ],
  })
  for (const [reason, alter] of [
    ['duplicate', (c) => (c.duplicate = true)],
    ['group', (c) => (c.logical[1] = 7)],
    ['multiple submissions', (c) => (c.flushes = 2)],
    ['identity', (c) => (c.timing.frame = 8)],
    ['missing', (c) => delete c.timing],
    ['disjoint', (c) => (c.timing.missing = 'disjoint')],
    ['resolution', (c) => (c.resolved = 14)],
    ['resolution', (c) => (c.resolved = 2015.001)],
    ['present count', (c) => c.timing.passes.pop()],
    ['broken pass', (c) => (c.timing.passes[1].milliseconds = null)],
    ['broken pass', (c) => (c.timing.passes[0].end = -1)],
    ['invalid union', (c) => (c.timing.gpu = 6)],
    ['wall', (c) => (c.completed = 14.64)],
  ]) {
    const c = clock()
    alter(c)
    assert.equal(timer(c, 'webgpu', 2, 1), reason)
  }
  assert.equal(timer(clock(), 'webgpu', 2, 2), 'generation')
})
test('WebGL takes the elapsed query only, never diagnostic pass costs', () => {
  const c = clock()
  assert.equal(timer(c, 'webgl2', 2, 1), 'missing elapsed')
  c.timing.elapsed = { nanoseconds: 5000000 }
  c.timing.passes.forEach((p) => (p.milliseconds = null))
  assert.deepEqual(timer(c, 'webgl2', 2, 1), { ms: 5, intervals: [[0, 5]] })
  c.timing.elapsed.nanoseconds = 6000000
  assert.equal(timer(c, 'webgl2', 2, 1), 'invalid union')
})
function controls() {
  return order.map((meta) => {
    const { path, rep } = meta
    const n = requests(path).length
    return {
      ...meta,
      observations: n,
      readerIssues: [],
      issues: [],
      completeBytes: false,
      measured: Object.fromEntries(Object.keys(budget.limits[path]).map((k) => [k, rep])),
      density: [1440, 1440],
      invalid: {},
      linked: n,
      displayed: n,
      views: path === 'pair' ? 2 : 1,
      missing: [],
      calibrations: 2,
      duplicates: 0,
      disordered: 0,
      qualitySubstitutions: 0,
      mainDigest: 'stable',
      gapsMs: { n: n - 1, max: 50 },
      arrivalMs: { n },
      feedbackMs: { n },
      repeats: [],
      cpuPairedMs: { n },
      cpuThreadMs: {},
      gpuMs: { n },
      cpuWallMs: {},
      completionMs: {},
      cpuInconsistent: 0,
      traceClock: { overrunUs: { n: 0 }, overOneUs: 0 },
      transitionBuckets: {},
      overBudget: 0,
      slow: { periods: {}, gpu: {}, wall: {}, afterSubmit: {} },
      images: 48,
      audio: 48,
      auxiliary: 48,
      attempts: 192,
      masterWav: true,
      stereo: 96000,
      sendingMs: 1,
      bridgeMs: 1,
    }
  })
}
test('a missing repetition, suspect clock, low half-density or unbounded bytes cannot pass', () => {
  const rows = controls()
  const [play, pair, seek, file] = rows
  play.cpuInconsistent = 1
  pair.density[1] = 1367
  seek.arrivalMs.n = 99
  file.images = 47
  const result = aggregate(rows)
  for (const key of ['play.cpuMs', 'pair.gpuMs', 'seek.exactMs', 'capture.wallMs', 'play.peakMiB'])
    assert(result.incomplete.includes('webgpu.' + key))
  const values = result.groups['webgl2.play'].limits
  assert.equal(values.coldMs.value, 3)
  assert.equal(values.readMiB.value, 5)
  assert.equal(values.peakMiB.value, undefined)
  assert.throws(() => aggregate(rows.slice(0, -1)))
  assert.throws(() => aggregate(rows.reverse()))
})

test('independent rail and projection check rejects wrong tick, camera, angle and section', () => {
  const row = {
    trace: { frame: 2592, section: 'loop', rig: 'return', tick: 6480 },
    pose: {
      position: [0, 1, 8],
      rotation: [0, 0, 0, 1],
      lens: { kind: 'perspective', nearM: 0.1, farM: 1000, verticalRad: 2 * Math.atan(0.5) },
    },
  }
  assert.deepEqual(optics([row], false).issues, [])
  const negative = structuredClone(row)
  negative.pose.rotation = [0, 0, 0, -1]
  assert.deepEqual(optics([negative], false).issues, [])
  for (const change of [
    (x) => x.trace.tick++,
    (x) => (x.trace.section = 'tracking'),
    (x) => (x.pose.position[2] += 0.002),
    (x) => (x.pose.rotation[1] = 0.01),
    (x) => (x.pose.rotation = [0, 0, 1, 0]),
    (x) => (x.pose.lens.verticalRad += 0.02),
  ]) {
    const example = structuredClone(row)
    change(example)
    assert.equal(optics([example], true).issues.length, 1)
  }
})

test('a change in the display invalidates the whole path, even if its measured latency is better', () => {
  const rows = controls()
  const changed = rows.find((r) => r.api === 'webgl2' && r.rep === 2 && r.path === 'pair')
  changed.issues.push('profile')
  changed.measured.presentMs = 0.5
  const report = aggregate(rows)
  const metrics = report.groups['webgl2.pair'].limits
  for (const reading of Object.values(metrics)) {
    assert.equal(reading.status, 'incomplete')
    assert.equal(reading.value, undefined)
  }
  assert.equal(metrics.presentMs.n, 4)
  assert.equal(report.groups['webgpu.pair'].limits.presentMs.n, 5)
})
test('a definitive miss uses the median of the five runs and the maximum per byte counter', () => {
  const rows = controls()
  for (const row of rows) {
    if (row.path === 'capture' && row.api === 'webgpu') {
      row.measured.wallMs = [100, 200, 18001, 19000, 50000][row.rep - 1]
      row.measured.uploadMiB = [3, 4, 5, 6, 641][row.rep - 1]
    }
  }
  const { over, groups } = aggregate(rows)
  assert.deepEqual(over, ['webgpu.capture.wallMs', 'webgpu.capture.uploadMiB'])
  assert.equal(groups['webgpu.capture'].limits.wallMs.value, 18001)
  assert.equal(groups['webgpu.capture'].limits.uploadMiB.value, 641)
})

test('RGB diagnostics skip optional alpha and marker rows, keep every color and locate first change', () => {
  const data = Uint8Array.from({ length: 3 * 3 * 4 }, (_, i) => i)
  const image = { width: 3, height: 3, data }
  const a = region(image, 1, 2, 2)
  assert.deepEqual(Array.from(a), [4, 5, 6, 8, 9, 10, 16, 17, 18, 20, 21, 22])
  const b = Buffer.from(a)
  b[7] += 3
  b[11] -= 9
  const report = difference(a, b, 2)
  assert.deepEqual(report.first, { x: 0, y: 1, channel: 'G', a: 17, b: 20 })
  assert.equal(report.p99, 9)
  assert.equal(report.histogram[0], 10)
  assert.equal(report.mean, 1)
  assert.equal(report.changed, 2)
  assert.throws(() => region(image, 2, 2, 1))
  assert.throws(() => difference(a, b.subarray(1), 2))
})
test('a rare disparity can be below p99 without disappearing from the exact comparison', () => {
  const a = Buffer.alloc(300),
    b = Buffer.alloc(300)
  b.fill(64, 297)
  const d = difference(a, b, 10)
  assert.equal(d.p99, 0)
  assert.equal(d.maximum, 64)
  assert.equal(d.changed, 3)
  b[296] = 1
  assert.equal(difference(a, b, 10).p99, 1)
})

test('an exception keeps its place with no derived events, zero costs, or shifted following runs', () => {
  const rows = controls()
  const index = 25
  assert.equal(rows[index].run, '4-webgpu-pair')
  rows[index] = { ...order[index], failed: true, issues: ['aborted'] }
  const all = aggregate(rows)
  assert.deepEqual(all.failedRuns, ['4-webgpu-pair'])
  const g = all.groups['webgpu.pair']
  assert.equal(g.requests, 4 * 2880)
  assert.equal(g.plannedRequests, 5 * 2880)
  assert.equal(g.limits.gpuMs.raw.n, 4)
  assert.equal(g.limits.gpuMs.raw.min, 1)
  assert.deepEqual(g.limits.presentMs.excluded, [4])
  assert.equal(g.limits.presentMs.value, undefined)
  assert.equal(all.groups['webgpu.seek'].limits.exactMs.value, 3)
  rows[index].api = 'webgl2'
  assert.throws(() => aggregate(rows))
})

test('an archive requires explicit evidence for every slot and rejects a second source', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'cinematic-archive-'))
  t.after(() => temp.remove())
  const index = 25,
    stats = order.filter((_, i) => i !== index)
  const create = (key) => writeFileSync(join(temp.path, key), '', { flag: 'wx' })
  for (const { run } of stats) create(run + '.json.gz')
  assert.throws(() => sources(temp.path, stats), /missing or ambiguous source/)
  const missing = order[index].run
  create(missing + '-failed.json')
  const plan = sources(temp.path, stats)
  assert.equal(plan[index].failed, true)
  assert.deepEqual(
    plan.map((r) => r.target),
    order,
  )
  assert.throws(() => sources(temp.path, stats.toReversed()))
  create(missing + '.json.gz')
  assert.throws(() => sources(temp.path, stats), /missing or ambiguous source/)
})
