/** Reduce output from the isolated consumer build and the guarded GPU probes.
 * This script never starts a browser or reruns a failed measurement. */
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const load = (path) => JSON.parse(readFileSync(path, 'utf8'))
const root = 'docs/features/motion-deformation/'
const report = load('dist/motion/acceptance.json')
assert.deepEqual(report.environments, ['source', 'installed'])
assert.equal(new Set(report.rows.map((r) => r.line)).size, 628)
for (const [suite, minimum] of Object.entries({
  'source-revisions': 5,
  'extended-sampling': 12,
  'mesh-collision': 10,
  'contact-journey': 4,
  'policy-world': 5,
})) {
  const probes = report.probes.filter((p) => p.path === 'tests/motion-' + suite + '.test.ts')
  assert(new Set(probes.map((p) => p.name)).size >= minimum, suite)
}
const table = [
  [
    'B',
    'candidate',
    'entry',
    'canonical',
    'condition',
    'tests (source + installed)',
    'rejection or totality rationale',
    'spec',
  ],
]
for (const row of report.rows) {
  assert.deepEqual(
    row.tests,
    row.invalid.total ? ['normal', 'boundary'] : ['normal', 'boundary', 'rejection'],
  )
  const why = row.rejection ?? row.invalid.total
  assert(why)
  table.push([
    row.line,
    row.name,
    row.entry,
    row.canonical,
    row.condition,
    row.tests.join('+'),
    why,
    row.file,
  ])
}
const apiNames = ['webgpu', 'webgl2']
function splits(d) {
  assert.deepEqual(
    d.splits.map((s) => s.path),
    ['cpu', 'vertex'],
  )
  const traces = d.splits.map(({ path, frames, released }) => {
    assert.equal(frames.length, 12)
    const tiles = []
    for (const [i, frame] of frames.entries()) {
      const tick = i + 1,
        source = tick - (i % 3),
        visible = tick < 3 ? null : Math.floor(tick / 3) * 3 - 2
      assert.deepEqual(
        [frame.tick, frame.source, frame.remaining, frame.drawn, frame.visible, frame.published],
        [tick, source, 4 - 2 * (i % 3), 2, visible, visible ? 6 : 0],
      )
      assert(frame.bytes > 0 && frame.transferBytes >= 0)
      const retained = i % 3 === 1 ? 2 : 1
      assert.equal(frame.retained.samples, retained)
      assert.equal(frame.retained.peak, retained)
      if (tick !== source) assert.equal(frame.transferBytes, 0)
      if (i) assert.notEqual(frame.live, frames[i - 1].live)
      assert.equal(frame.faces.length, frame.published)
      const locations = frame.faces.map((f) => f.left + f.top * 1024)
      assert.equal(new Set(locations).size, frame.published)
      if (visible && i > 2) {
        if (frame.remaining) assert.deepEqual(frame.faces, frames[i - 1].faces)
        else assert(locations.every((k) => !tiles.at(-1).includes(k)))
      }
      tiles.push(locations)
      for (const f of frame.faces)
        assert(f.covered > 0 && f.interior > 0 && !f.miss && !f.stale && f.depthError <= 1e-5)
    }
    assert(Object.values(released).length > 0 && Object.values(released).every((n) => n === 0))
    const all = frames.flatMap((f) => f.faces)
    return {
      path,
      source: frames.map((f) => f.source),
      visible: frames.map((f) => f.visible),
      remaining: frames.map((f) => f.remaining),
      published: frames.map((f) => f.published),
      tileOrigins: tiles.filter((_, i) => i % 3 === 2),
      readbacks: all.length,
      maxDepthError: Math.max(...all.map((f) => f.depthError)),
      liveVertexZ: frames.map((f) => f.live),
      covered: frames.filter((f) => !f.remaining).map((f) => f.faces.map((t) => t.covered)),
      miss: 0,
      stale: 0,
      peakFrozenBytes: Math.max(...frames.map((f) => f.bytes)),
      peakTransferBytes: Math.max(...frames.map((f) => f.transferBytes)),
      released,
    }
  })
  assert.deepEqual(traces[0].covered, traces[1].covered)
  return traces
}
function garden(frames) {
  assert.deepEqual(
    frames.map((r) => r.revision),
    [7, 7, 7, 8, 7, 8],
  )
  assert.deepEqual(
    frames.map((r) => r.speed),
    [0, 5, 10, 10, 10, 10],
  )
  assert.deepEqual(
    frames.map((r) => r.angle),
    [0, 45, 90, 90, 90, 90],
  )
  assert.deepEqual(frames[2], frames[4])
  assert.deepEqual(frames[3], frames[5])
  assert.notEqual(frames[2].covered[1], frames[3].covered[1])
  return frames.map(({ revision, speed, angle, hits, covered }) => {
    assert.equal(covered[0], frames[0].covered[0])
    assert.deepEqual(hits[0], frames[0].hits[0])
    const faces = hits[1].map((h) => h.face)
    assert.equal(new Set(faces).size, revision === 8 ? 6 : 4)
    const maxError = Math.max(...hits.flat().map((h) => Math.abs(h.actual - h.expected)))
    assert(maxError < 1e-6)
    return { revision, speed, angle, covered, faces, selected: hits.flat().length, maxError }
  })
}
function elapsed(d) {
  const rows = d.day.flatMap((s, stage) =>
    s.timings.map((t, i) => {
      assert.equal(t.individual.length, 1)
      const [{ run, session, generation, seq, submission, elapsed: e }] = t.individual
      assert.deepEqual({ run, session, generation }, d.device.key)
      assert.equal(seq, i)
      assert.equal(submission, s.frames[i].submissions[0])
      if (!e) {
        assert(t.missing && t.missing !== 'range' && t.gpu === null)
        return { stage, seq, submission, missing: t.missing }
      }
      assert(Number.isSafeInteger(e.nanoseconds) && e.nanoseconds >= 0)
      assert(Number.isFinite(e.collectionMs) && e.collectionMs >= 0)
      assert.equal(e.completionMs, s.frames[i].idleMs)
      const ms = e.nanoseconds / 1e6
      const reason =
        ms > e.collectionMs + 0.35 ? 'query' : ms > e.completionMs + 0.35 ? 'completion' : null
      assert.equal(e.rejectedAt, reason)
      assert.equal(t.missing, reason ? 'range' : null)
      assert.equal(t.gpu, reason ? null : ms)
      return { stage, seq, submission, ...e }
    }),
  )
  const rejected = rows.filter((r) => r.rejectedAt)
  const { bits, draws, rows: control } = d.control
  assert(bits > 0 && draws === 24)
  assert.deepEqual(
    control.map((c) => c.flush),
    [false, true, true, false, false, true, true, false],
  )
  for (const c of control) {
    assert.deepEqual(c.pixel, control[0].pixel)
    assert.equal(c.disjoint, false)
    assert(c.collectionMs >= c.completionMs && Number.isFinite(c.collectionMs) && c.completionMs >= 0)
    assert(Number.isSafeInteger(c.nanoseconds) && c.nanoseconds > 0)
    assert(c.nanoseconds / 1e6 <= c.completionMs + 0.35)
  }
  return {
    interval: d.device.timing.interval,
    slackMs: 0.35,
    accepted: rows.filter((r) => r.rejectedAt === null).length,
    query: rejected.filter((r) => r.rejectedAt === 'query').length,
    completion: rejected.filter((r) => r.rejectedAt === 'completion').length,
    exceedsBoth: rejected.filter(
      (r) => r.nanoseconds / 1e6 > Math.max(r.completionMs, r.collectionMs) + 0.35,
    ).length,
    rows,
    control: d.control,
  }
}
function verify(api, d) {
  assert.equal(d.api, api)
  assert.equal(d.passed, true)
  assert.equal(d.device.adapter.fallback, false)
  assert.deepEqual(
    d.probes.map((p) => p.name),
    ['field', 'sky', 'cells'],
  )
  const [field, sky, cells] = d.probes.map((p) => p.result)
  assert.deepEqual(
    field.map((p) => p.cpu),
    [0.2, 0.8],
  )
  assert(field.every((p) => p.pixels.error <= 1e-5))
  assert.equal(sky.evaluations, 61)
  const completed = sky.frames.map((f) => f.completed)
  assert.deepEqual(completed, [1, 1, 1, 1, 5, 5])
  assert(cells.passed)
  assert.deepEqual(
    d.day.map((s) => [s.name, s.count]),
    [
      ['base', 1],
      ['base', 7],
      ['half', 31],
      ['base', 31],
      ['base720', 1],
    ],
  )
  const seen = new Set()
  assert.equal(d.run, d.device.key.run)
  const day = d.day.map(({ count, viewport, frames, timings }) => {
    assert.equal(frames.length, count)
    assert.equal(timings.length, count)
    assert.equal(viewport.dpr, 1)
    const size = [viewport.width, viewport.height]
    for (const [i, r] of frames.entries()) {
      assert.equal(r.seq, i)
      assert.equal(r.revision, i * 2 + 1)
      assert.equal(r.tick, i * 2)
      assert.deepEqual(r.renderSize, size)
      assert.deepEqual(r.outputSize, size)
    }
    const timing = {}
    for (const [i, t] of timings.entries()) {
      assert.equal(t.individual.length, 1)
      const [{ submission, run, session, generation, seq, gpu, missing }] = t.individual
      assert.deepEqual({ run, session, generation }, d.device.key)
      assert.deepEqual(frames[i].submissions, [submission])
      assert.equal(seq, i)
      assert(Number.isSafeInteger(submission) && !seen.has(submission))
      seen.add(submission)
      assert.equal(t.missing, missing ?? null)
      assert.equal(t.gpu, gpu)
      if (missing) {
        assert.equal(gpu, null)
        assert.equal(t.timed, null)
      } else {
        assert(Number.isFinite(gpu) && gpu > 0 && gpu <= frames[i].idleMs + 0.35)
        assert.equal(t.timed, submission)
      }
      const key = t.missing ?? 'accepted'
      timing[key] = (timing[key] ?? 0) + 1
    }
    return { size, count, timing }
  })
  assert.deepEqual(
    d.motion.map((m) => [m.path, m.cut]),
    [
      ['cpu', false],
      ['vertex', false],
      ['cpu', true],
      ['vertex', true],
    ],
  )
  const motion = d.motion.map(({ path, cut, frames }) => {
    assert.deepEqual(
      frames.map((f) => f.id + f.tick),
      [
        'A10',
        'B10',
        'C10',
        'A11',
        'B11',
        'A12',
        'B12',
        'C12',
        'A13',
        'B13',
        'C13',
        'A14',
        'A15',
        'A16',
        'A17',
        'A18',
        'A19',
      ],
    )
    assert.deepEqual(
      frames.filter((f) => f.rejected),
      [{ tick: 11, id: 'B', rejected: true }],
    )
    const samples = frames.filter((f) => !f.rejected)
    const checks = samples.map((f) => f.readback)
    const max = (key) => Math.max(...checks.map((r) => r[key]))
    assert(max('error') < 0.0001 && max('uvError') <= 2 ** -10 && max('reactiveError') <= 1 / 255)
    const expected = [0, 0, 0, 0.0625, 0.0625, 0.125, 0.125, 0, 0, 0, 0, 0.025, -0.025, 0, 0, 0]
    assert.equal(checks.length, expected.length)
    checks.forEach((r, i) => {
      assert.equal(r.id, samples[i].id)
      assert.equal(r.tick, samples[i].tick)
      assert(Math.abs(r.expected - expected[i]) <= Number.EPSILON)
      assert(Math.abs(r.actual - expected[i]) <= 2 ** -10)
      for (const mask of [r.body, r.shadow])
        assert(mask.interior > 0 && mask.covered > 0 && mask.miss === 0 && mask.stale === 0)
    })
    const coverage = (name) => checks.map((r) => r[name].covered)
    return {
      path,
      cut,
      accepted: checks.length,
      rejected: ['B11'],
      maxChannelError: max('error'),
      maxUVError: max('uvError'),
      maxReactiveError: max('reactiveError'),
      uv12: checks.filter((r) => r.tick === 12).map((r) => r.actual),
      morphAndCamera: checks.filter((r) => [15, 16].includes(r.tick)).map((r) => r.actual),
      bodyPixels: coverage('body'),
      shadowPixels: coverage('shadow'),
      miss: 0,
      stale: 0,
      peakRetainedBytes: Math.max(...samples.map((f) => f.retained.bytes)),
      peakSamples: Math.max(...samples.map((f) => f.retained.peak)),
    }
  })
  for (const [a, b] of [
    [0, 1],
    [2, 3],
  ])
    for (const key of ['bodyPixels', 'shadowPixels']) assert.deepEqual(motion[a][key], motion[b][key])
  assert.equal(d.finished.stats.buffers, 0)
  assert.equal(d.finished.stats.textures, 0)
  assert(d.finished.anomalies.every((a) => Object.values(a).every((v) => !v)))
  return {
    api,
    started: d.started,
    browser: d.browser,
    adapter: d.device.adapter,
    field,
    sky: { evaluations: sky.evaluations, completed },
    cells: {
      samples: cells.samples,
      maxError: Math.max(cells.nearest.error, cells.next.error, cells.edge.error),
    },
    day,
    motion,
    splits: splits(d),
    garden: garden(d.garden),
    ...(api === 'webgl2' && { elapsed: elapsed(d) }),
    finish: d.finished.stats,
  }
}
const raw = (api) => load('artifacts/motion-03/motion-' + api + '.json')
const reports = apiNames.map((api) => verify(api, raw(api)))
assert(Date.parse(reports[0].started) < Date.parse(reports[1].started))
// Keep the real observations and the checked-in evidence untouched during negative tests.
if (process.argv.includes('--check-rejections')) {
  const mutations = [
    ['wrong device', 'webgpu', (d) => d.day[0].timings[0].individual[0].generation++],
    [
      'empty timing',
      'webgpu',
      (d) => {
        const t = d.day.flatMap((s) => s.timings).find((t) => t.gpu !== null)
        t.gpu = t.individual[0].gpu = null
      },
    ],
    ['disjoint counter', 'webgl2', (d) => (d.control.rows[2].disjoint = true)],
    [
      'wrong evaluation stage',
      'webgl2',
      (d) => {
        const { elapsed } = d.day[3].timings[27].individual[0]
        elapsed.rejectedAt = elapsed.rejectedAt === null ? 'query' : null
      },
    ],
    ['wrong source tick', 'webgl2', (d) => d.splits[1].frames[2].source++],
    ['stale face', 'webgpu', (d) => (d.splits[1].frames[3].faces[0].stale = 1)],
    ['unreleased geometry', 'webgpu', (d) => (d.splits[0].released.bytes = 5)],
    ['failed edit undo', 'webgl2', (d) => d.garden[4].covered[1]++],
    ['different view', 'webgpu', (d) => (d.motion[0].frames[0].readback.id = 'C')],
  ]
  for (const [label, api, mutate] of mutations) {
    const d = raw(api)
    mutate(d)
    assert.throws(() => verify(api, d), assert.AssertionError, label)
  }
  console.log('Rejected', mutations.length, 'altered hardware records')
} else {
  writeFileSync(
    root + 'acceptance.tsv',
    table.map((row) => row.map((c) => String(c).replace(/[\r\n\t]/g, ' ')).join('\t')).join('\n') + '\n',
  )
  writeFileSync(root + 'gpu-evidence.json', JSON.stringify(reports, null, 2) + '\n')
  console.log(
    'Verified',
    table.length - 1,
    'source and installed rows,',
    reports.length,
    'hardware APIs',
  )
}
