// Read only the closed 04 visits. No device, renderer, production statistics or 04 auditor imports.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const hash = (data) => createHash('sha256').update(data).digest('hex')
const published = (name) =>
  JSON.parse(
    readFileSync(
      new URL('../../../../docs/features/rendering/v3/measurements/' + name + '.json', import.meta.url),
    ),
  )
const apis = ['webgpu', 'webgl2']
const finite = (n) => Number.isFinite(n) && n >= 0

function ranks(values) {
  assert(values.length && values.every(finite))
  const v = values.toSorted((a, b) => a - b)
  const rank = (p) => v[Math.floor((v.length * p - 1) / 100)]
  return { n: v.length, p50: rank(50), p95: rank(95), p99: rank(99) }
}

// Sweep integer nanosecond endpoints, so overlapping tiled passes count once.
export function covered(passes) {
  const events = []
  for (const { begin, end, milliseconds } of passes) {
    if (milliseconds === null) {
      assert.equal(begin, 0)
      assert.equal(end, 0)
      continue
    }
    assert(finite(begin) && finite(end) && end >= begin, 'bad interval')
    assert.equal(milliseconds, end - begin)
    events.push([Math.round(begin * 1e6), 1], [Math.round(end * 1e6), -1])
  }
  assert(events.length, 'no measured pass')
  let ns = 0,
    active = 0,
    previous = 0
  for (const [time, delta] of events.sort((a, b) => a[0] - b[0])) {
    if (active) ns += time - previous
    active += delta
    previous = time
  }
  return ns / 1e6
}

// This trace has exactly one eye and no separate shared work. Readback skips one encoder id.
export function ticket(frame, key, api, seq, id) {
  assert.equal(frame.seq, seq)
  assert.deepEqual(frame.submissions, [id], 'unexpected submission')
  assert.equal(frame.individual.length, 1)
  const item = frame.individual[0]
  const expected = {
    ...key,
    display: 'yardDisplay',
    displayGeneration: 1,
    seq,
    submission: id,
    order: 0,
    view: 'eye0',
  }
  for (const [name, value] of Object.entries(expected)) assert.equal(item[name], value, 'wrong ' + name)
  assert(finite(frame.submitMs) && finite(frame.idleMs) && frame.submitMs <= frame.idleMs)
  assert.equal(frame.gpu, item.gpu)
  assert.equal(frame.lastGpu, item.gpu)
  assert.equal(frame.missing, item.missing ?? null)
  if (item.gpu === null) {
    assert.equal(frame.timed, null)
    assert.equal(item.missing, 'range')
  } else {
    assert.equal(item.missing, undefined)
    assert.equal(frame.timed, id, 'wrong timer')
    assert(finite(item.gpu) && item.gpu <= frame.idleMs + 0.35)
  }
  if (api === 'webgpu') {
    assert(
      item.gpu !== null && Math.abs(covered(item.passes) - item.gpu) < 1e-9,
      'duration vs intervals',
    )
  } else {
    assert.equal(api, 'webgl2')
    assert(
      item.passes.every((p) => p.milliseconds === null),
      'unknown WebGL pass durations',
    )
  }
  assert.deepEqual(
    frame.passes,
    item.passes.filter((p) => p.milliseconds !== null).map((p) => [p.label, p.milliseconds]),
  )
}

// Mutate real copies before digest checks. Metadata remains current in the copied-value case.
function challenge(raw) {
  const [previous, next] = raw.data.runs[1].sequence.slice(2)
  const verify = (f) => ticket(f, raw.adapter.key, raw.api, 3, 35)
  verify(next)
  for (const [field, value] of Object.entries({
    generation: 2,
    displayGeneration: 2,
    submission: previous.timed,
    session: 'foreign',
    view: 'eye1',
  })) {
    const clone = structuredClone(next)
    clone.individual[0][field] = value
    assert.throws(() => verify(clone), new RegExp('wrong ' + field))
  }
  assert.throws(() => verify({ ...next, timed: previous.timed }), /wrong timer/)
  const copied = structuredClone(next)
  copied.gpu = copied.lastGpu = copied.individual[0].gpu = previous.gpu
  assert.throws(() => verify(copied), /duration vs intervals/)
}

function day(raw, record) {
  const { api, adapter, data, anomalies } = raw
  const { width, height, views } = data.config
  assert.equal(views, 1)
  assert.deepEqual(adapter.viewport, { width, height, dpr: 1 })
  assert.equal(adapter.timing.interval, api === 'webgpu' ? 'nonempty-pass-union' : 'whole-submission')
  assert.deepEqual(data.tape, { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 })
  const late = anomalies.reduce((sum, a) => {
    assert.equal(a.orphan + a.duplicate, 0)
    return sum + a.late
  }, 0)
  if (data.extent === 'playback') {
    const ms = data.timestamps.slice(1).map((v, i) => v - data.timestamps[i])
    assert.equal(ms.length, 30)
    assert.deepEqual(ms, data.intervals)
    assert.deepEqual(ranks(ms), data.summary)
    assert.deepEqual({ ...ranks(ms), max: Math.max(...ms) }, record.playback)
    return { late, intervals: ms.length }
  }
  assert.equal(late, 0)
  const roles =
    data.extent === 'full'
      ? ['warmup', 'measure', 'measure', 'measure', 'measure', 'capture']
      : ['capture']
  assert.deepEqual(
    data.runs.map((r) => r.role),
    roles,
  )
  const rows = []
  let id = 1
  for (const [run, r] of data.runs.entries()) {
    assert(r.readyMs < 55000 && finite(r.readyMs))
    assert.equal(r.sequence.length, { smoke: 1, short: 7, full: 31 }[data.extent])
    const capture = r.role === 'capture'
    for (const [seq, f] of r.sequence.entries()) {
      ticket(f, adapter.key, api, seq, id)
      assert.deepEqual(f.outputSize, [width, height])
      assert.deepEqual(f.renderSize, [width, height])
      assert.equal(f.through, Math.round((seq * 1e6) / 60))
      assert.equal(f.revision, 2 * seq + 1)
      assert.equal(f.tick, 2 * seq)
      assert(f.idleMs < 15000)
      assert(capture ? finite(f.readbackMs) : f.readbackMs === null)
      id += capture ? 2 : 1
      if (r.role === 'measure') rows.push({ run, ...f })
    }
  }
  if (!rows.length) return
  const peak = Math.max(...rows.filter((f) => f.memory).map((f) => f.memory.estimated))
  const summary = {},
    worst = {},
    counts = {}
  const later = rows.filter((f) => f.seq)
  for (const [part, list] of [
    ['first', rows.filter((f) => !f.seq)],
    ['later', later],
  ]) {
    const valid = list.filter((f) => f.timed !== null).length
    const range = list.length - valid
    counts[part] = { total: list.length, valid, missing: range ? { range } : {} }
    assert.deepEqual(counts[part], data[part])
    for (const k of ['submitMs', 'idleMs', 'simulationMs', 'gpu', 'lastGpu', 'upload']) {
      const present = list.filter((r) => r[k] !== null)
      if (!present.length) continue
      const name = part + '.' + k
      summary[name] = ranks(present.map((f) => f[k]))
      const max = present.reduce((x, y) => (x[k] >= y[k] ? x : y))
      worst[name] = { seq: max.seq, run: max.run, value: max[k] }
    }
  }
  const passes = Object.fromEntries(
    Object.entries(
      Object.groupBy(
        later.flatMap((f) => f.passes),
        ([label]) => label,
      ),
    ).map(([label, p]) => [label, ranks(p.map((a) => a[1]))]),
  )
  assert.deepEqual(passes, data.passes)
  assert.deepEqual(summary, data.summary)
  assert.deepEqual(worst, data.worst)
  const timerPass = counts.later.valid >= 114
  if (record) {
    assert.deepEqual(worst, record.worst)
    assert.deepEqual(summary, record.summary)
    assert.deepEqual(counts, record.counts)
    assert.equal(peak, record.peakEstimatedBytes)
    assert.equal(timerPass, record.timerPass)
  }
  const stale = later.filter((f) => f.observed !== null && f.observed !== f.submissions[0])
  assert(stale.every((f) => f.timed === null))
  return {
    timerPass,
    counts,
    stale: stale.length,
    empty: later.filter((f) => f.observed === null).length,
    idle: summary['later.idleMs'],
  }
}

// The frozen report's tail includes every frame > 186, although capture ids skip readbacks.
// Only remove rows that can be joined back to an identical, already counted receipt.
export function correctTail({ rows, diagnosticTail }) {
  const main = new Map(
    rows.map(([, , frame, passes, wall, ns, accepted]) => [
      frame,
      { frame, passes, wall, ns, accepted },
    ]),
  )
  assert.equal(main.size, 186)
  const duplicates = [],
    remainder = [],
    seen = new Set()
  for (const item of diagnosticTail) {
    assert(!seen.has(item.frame), 'duplicate query in tail')
    seen.add(item.frame)
    if (main.has(item.frame)) {
      assert.deepEqual(item, main.get(item.frame), 'inconsistent duplicated query')
      duplicates.push(item.frame)
    } else remainder.push(item)
  }
  assert.equal(remainder.length, 31)
  return { duplicates, diagnosticTail: remainder }
}

function webglDiagnostic(raw, record) {
  const queries = raw.stats.elapsedLog
  const byId = new Map(queries.map((q) => [q.frame, q]))
  assert.equal(byId.size, 217)
  assert.equal(queries.length, 217)
  const gap = [],
    wall = [],
    gpu = [],
    idle = [],
    rows = []
  for (const [index, r] of raw.data.runs.entries())
    for (const f of r.sequence) {
      const id = f.submissions[0]
      const { ns, wall: ms, passes, accepted } = byId.get(id)
      byId.delete(id)
      assert.equal(accepted, ns / 1e6 <= ms + 0.35)
      rows.push([index, f.seq, id, passes, ms, ns, accepted, f.submitMs, f.idleMs, f.missing])
      if (r.role === 'measure' && f.seq) {
        assert(!accepted && f.missing === 'range')
        gap.push(ns / 1e6 - ms)
        gpu.push(ns / 1e6)
        idle.push(f.idleMs)
        wall.push(ms)
      }
    }
  assert.equal(gap.length, 120)
  assert.deepEqual(rows, record.rows)
  const corrected = correctTail(record)
  assert.deepEqual([...byId.values()], corrected.diagnosticTail)
  const result = {
    minimumGap: Math.min(...gap),
    queryP50: ranks(gpu).p50,
    wallP50: ranks(wall).p50,
    idleP50: ranks(idle).p50,
  }
  const { rawMinusWall, rawMs, wallMs, idleMs } = record.stats
  assert.deepEqual(result, {
    minimumGap: rawMinusWall.min,
    queryP50: rawMs.p50,
    wallP50: wallMs.p50,
    idleP50: idleMs.p50,
  })
  return { ...result, ...corrected }
}

const visitCounts = {
  measured: 74,
  'range/measured': 1,
  'candidate/measured': 12,
  'r2/measured': 12,
  'r3/measured': 18,
  'r3/diagnostics': 8,
  'fixed/measured': 2,
  'flow/measured': 24,
  gravel: 672,
}

const reports = {
  measured: 'baseline',
  'range/measured': 'webgl-query',
  'candidate/measured': 'r1',
  'r2/measured': 'r2',
  'r3/measured': 'r3',
}

function entryOrder(closed) {
  const baseline = closed.filter(({ dir }) => dir === 'measured').map(({ end }) => end)
  assert.deepEqual(
    baseline.map(({ api }) => api),
    apis.flatMap((api) => Array(37).fill(api)),
  )
  for (const api of apis) {
    const visits = baseline.filter((v) => v.api === api)
    assert.deepEqual(
      visits.slice(0, 5).map(({ scene, params }) => params[1] ?? scene),
      ['field', 'sky', 'cells', 'smoke', 'short'],
    )
    const scenes = [
      'half',
      'base',
      'reference',
      'referenceHalf',
      'base720',
      'reference720',
      'base1080',
      'reference1080',
    ]
    assert.deepEqual(
      visits.slice(5).map(({ params }) => params),
      scenes.flatMap((name) => ['full', 'full', 'playback', 'playback'].map((type) => [name, type])),
    )
  }
}

function journal(base) {
  const runs = new Set(),
    sessions = new Set(),
    all = [],
    conflicts = []
  for (const [dir, count] of Object.entries(visitCounts)) {
    const text = readFileSync(join(base, dir, 'visits.jsonl'), 'utf8')
    const entries = text.trim().split('\n').map(JSON.parse)
    const starts = entries.filter((e) => e.event === 'start')
    const ends = entries.filter((e) => e.event === 'complete')
    assert(entries.every((e) => ['start', 'complete', 'conflict'].includes(e.event)))
    assert.equal(starts.length, count)
    assert.equal(ends.length, count)
    for (const e of entries) if (e.event === 'conflict') conflicts.push(e)
    const name = reports[dir]
    const source = name && published(name)
    const report = source?.report ?? source
    if (report?.journal) assert.equal(hash(text), report.journal)
    for (const [i, start] of starts.entries()) {
      const end = ends[i]
      for (const k of ['api', 'scene', 'params', 'file']) assert.deepEqual(start[k], end[k])
      assert(/^[\w.\[\]-]+\.json$/.test(end.file))
      assert(apis.includes(end.api) && ['day', 'field', 'sky', 'cells', 'gravel'].includes(end.scene))
      assert(end.run && end.session && !runs.has(end.run) && !sessions.has(end.session))
      runs.add(end.run)
      sessions.add(end.session)
      assert.equal(end.generation, 1)
      const record = report?.runs?.[i] ?? report
      if (record?.file) assert.equal(record.file, end.file)
      all.push({ dir, start: Date.parse(start.time), stop: Date.parse(end.time), end, record })
    }
  }
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0].pid, '29011')
  assert(!conflicts[0].session)
  const lock = readFileSync(
    join(base, 'live/webgpu-field.json.111fcdc8-cd45-4e0c-98a0-e69b3478e604.partial.json'),
  )
  assert.equal(hash(lock), '259d2442222f9fcaf3295f4c014726261e8bf156885849440f061576209adcfd')
  let previous = 0
  for (const { start, stop } of all.sort((a, b) => a.start - b.start)) {
    assert(start >= previous && stop > start, 'overlapping or reversed visits')
    previous = stop
  }
  entryOrder(all)
  return all
}

function verifyPairs(results, tag) {
  const audit = published(tag)
  return apis.flatMap((api) =>
    ['AB', 'BA'].map((order) => {
      const [A, B] = ['A', 'B'].map((side) => api + '-' + tag + '-' + order + '-' + side + '.json')
      const a = results[A],
        b = results[B]
      assert(order === 'AB' ? a.stop <= b.start : b.stop <= a.start)
      assert.deepEqual(a.config, audit.settings.A)
      assert.deepEqual(b.config, audit.settings.B)
      const gain = ((a.idle.p50 - b.idle.p50) * 100) / a.idle.p50
      const tail = ((b.idle.p95 - a.idle.p95) * 100) / a.idle.p95
      const timerPass = a.timerPass && b.timerPass
      const wallPass = gain >= 5 && tail <= 10
      const expected = audit.pairs.find((p) => p.order === order && p.cost.api === api)
      assert.deepEqual({ api, A, B, gain, tail, timerPass, wallPass }, expected.cost)
      return { api, order, gain, tail, timerPass, wallPass }
    }),
  )
}

function totals(records) {
  const out = { sessions: records.length, first: 0, valid: 0, range: 0, stale: 0, empty: 0, eligible: 0 }
  for (const r of records) {
    out.first += r.counts.first.valid
    out.valid += r.counts.later.valid
    out.range += r.counts.later.missing.range ?? 0
    out.stale += r.stale
    out.empty += r.empty
    out.eligible += Number(r.timerPass)
  }
  assert.equal(out.valid + out.range, out.sessions * 120)
  return out
}

export function verify(base) {
  const visits = journal(base)
  const devices = {},
    results = {}
  let diagnostic
  for (const { dir, start, stop, end, record } of visits) {
    const bytes = readFileSync(join(base, dir, end.file))
    const raw = JSON.parse(bytes)
    const { api, adapter, stats } = raw
    assert.equal(api, end.api)
    assert.equal(raw.kind, end.scene)
    assert.equal(raw.browser, '159.0.8154.113')
    assert.equal(adapter.adapter.fallback, false)
    devices[api] ??= adapter.adapter
    assert.deepEqual(devices[api], adapter.adapter)
    const { run, session, generation } = end
    assert.deepEqual(adapter.key, { run, session, generation })
    assert.equal(stats.textures, 0)
    assert.equal(stats.buffers, 0)
    if (end.file === 'webgpu-base-1.json') challenge(raw)
    if (raw.kind === 'day') {
      assert.deepEqual(end.params, [raw.data.name, raw.data.extent])
      const data = day(raw, record?.input ? null : record)
      const config = raw.data.config
      if (dir === 'range/measured') diagnostic = webglDiagnostic(raw, record)
      else if (data) results[end.file] = { api, dir, start, stop, config, ...data }
    }
    if (record) assert.equal(hash(bytes), record.sha256, end.file)
  }
  const baseline = {},
    candidates = {}
  for (const api of apis) {
    const data = Object.values(results).filter((r) => r.api === api)
    const full = data.filter((r) => r.counts)
    const play = data.filter((r) => r.intervals)
    assert.equal(play.length, 16)
    const total = (key) => play.reduce((sum, r) => sum + r[key], 0)
    baseline[api] = {
      ...totals(full.filter((r) => r.dir === 'measured')),
      playbackIntervals: total('intervals'),
      latePlayback: total('late'),
    }
    candidates[api] = totals(full.filter((r) => r.dir !== 'measured'))
  }
  const pairs = Object.fromEntries(['r1', 'r2', 'r3'].map((tag) => [tag, verifyPairs(results, tag)]))
  return { closed: visits.length, devices, baseline, candidates, diagnostic, pairs }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(verify(process.argv[2]), null, 2))
}
