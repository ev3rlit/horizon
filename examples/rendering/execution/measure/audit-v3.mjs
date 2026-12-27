// Parse the closed browser's receipts. Missing device times stay missing.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const tape = { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 }
const fields = ['submitMs', 'idleMs', 'gpu', 'lastGpu', 'simulationMs', 'upload']
const finite = (n) => Number.isFinite(n) && n >= 0

function quantiles(values) {
  assert(values.length && values.every(finite))
  const list = [...values].sort((a, b) => a - b)
  const at = (rank) => list[Math.ceil((rank * list.length) / 100) - 1]
  return { n: list.length, p50: at(50), p95: at(95), p99: at(99) }
}

function released(stats) {
  for (const key of ['buffers', 'textures', 'framebuffers', 'vertexArrays', 'programs'])
    if (key in stats) assert.equal(stats[key], 0, key)
  assert.equal(stats.buffers, 0)
  assert.equal(stats.textures, 0)
}

export function checkFrame(f, key, size, seen, views = 1) {
  assert.deepEqual(f.renderSize, size)
  assert.deepEqual(f.outputSize, size)
  assert.equal(f.through, Math.round((f.seq * 1e6) / 60))
  assert.equal(f.tick, 2 * f.seq)
  assert.equal(f.revision, 2 * f.seq + 1)
  assert(Math.abs(f.drift - (2 * f.through + 2 * Math.max(0, f.through - 250000)) / 1e6) < 1e-9)
  assert(finite(f.idleMs) && finite(f.submitMs) && f.idleMs >= f.submitMs)
  assert(Number.isSafeInteger(views) && views > 0)
  const ids = Array.from({ length: views }, (_, i) => 'eye' + i)
  if (f.submissions.length === views + 1) ids.unshift('shared')
  assert.deepEqual(
    f.individual.map((row) => row.view),
    ids,
  )
  assert.equal(f.individual.length, f.submissions.length)
  for (const [order, s] of f.individual.entries()) {
    for (const id of ['run', 'session', 'generation']) assert.equal(s[id], key[id])
    assert.equal(s.order, order)
    assert(Number.isSafeInteger(s.submission) && s.submission >= 0)
    assert.equal(s.submission, f.submissions[order])
    assert(!seen.has(s.submission), 'Duplicate submission')
    seen.add(s.submission)
    assert.equal(s.display, 'yardDisplay')
    assert.equal(s.seq, f.seq)
    assert.equal(s.displayGeneration, 1)
    assert(!['identity', 'lost', 'replaced'].includes(s.missing))
    if (s.missing) assert.equal(s.gpu, null)
    else assert(finite(s.gpu) && s.gpu <= f.idleMs + 0.35)
  }
  const last = f.individual.at(-1)
  assert.equal(f.lastGpu, last.gpu)
  assert.equal(f.timed, last.gpu === null ? null : last.submission)
  assert.equal(f.missing, f.individual.length > 1 ? 'multiple' : (last.missing ?? null))
  assert.equal(f.gpu, f.missing ? null : last.gpu)
}

export function audit(file) {
  const raw = readFileSync(file)
  const { kind, api, browser, adapter, stats, anomalies, data } = JSON.parse(raw)
  assert.equal(kind, 'day')
  assert(['webgpu', 'webgl2'].includes(api))
  assert(browser && !adapter.adapter.fallback)
  const { key, viewport } = adapter
  assert(key.run && key.session && key.generation === 1)
  const { width, height } = data.config
  assert.deepEqual(viewport, { width, height, dpr: 1 })
  assert.deepEqual(data.tape, tape)
  released(stats)
  const base = {
    file: basename(file),
    sha256: digest(raw),
    api,
    browser,
    key,
    adapter: adapter.adapter,
    timer: adapter.timing.interval,
    setting: data.name,
    config: data.config,
    extent: data.extent,
    anomalies,
  }
  if (data.extent === 'playback') {
    assert.equal(data.timestamps.length, 31)
    const ms = data.timestamps.slice(1).map((v, i) => v - data.timestamps[i])
    assert.deepEqual(ms, data.intervals)
    assert.deepEqual(quantiles(ms), data.summary)
    return { ...base, playback: { ...data.summary, max: Math.max(...ms) } }
  }
  const full = data.extent === 'full'
  assert.deepEqual(
    data.runs.map((r) => r.role),
    full ? ['warmup', 'measure', 'measure', 'measure', 'measure', 'capture'] : ['capture'],
  )
  const seen = new Set(),
    metrics = {},
    counts = {},
    worst = {},
    peaks = []
  const inputs = []
  for (const [run, r] of data.runs.entries()) {
    released(r.released)
    assert.equal(r.sequence.length, data.extent === 'smoke' ? 1 : data.extent === 'short' ? 7 : 31)
    for (const [i, f] of r.sequence.entries()) {
      assert.equal(f.seq, i)
      checkFrame(f, key, [width, height], seen, data.config.views)
      const { position, direction, drift, sky, age, published } = f
      const record = { position, direction, drift, sky, age, published }
      if (!run) inputs.push(record)
      else assert.deepEqual(record, inputs[i])
      if (r.role === 'capture') assert(finite(f.readbackMs))
      else assert.equal(f.readbackMs, null)
      if (r.role !== 'measure') continue
      const phase = i ? 'later' : 'first'
      const counter = (counts[phase] ??= { total: 0, valid: 0, missing: {} })
      counter.total++
      if (f.missing) counter.missing[f.missing] = (counter.missing[f.missing] ?? 0) + 1
      else counter.valid++
      if (f.memory) peaks.push(f.memory.estimated)
      for (const field of fields) {
        const name = phase + '.' + field,
          value = f[field]
        if (value === null) continue
        ;(metrics[name] ??= []).push(value)
        if (!worst[name] || value > worst[name].value) worst[name] = { run, seq: i, value }
      }
    }
  }
  const history = digest(JSON.stringify(inputs))
  if (!full) return { ...base, history }
  assert(peaks.length && peaks.every(finite))
  assert.equal(counts.first.total, 4)
  assert.equal(counts.later.total, 120)
  assert.deepEqual(counts.first, data.first)
  assert.deepEqual(counts.later, data.later)
  assert.deepEqual(worst, data.worst)
  const summary = Object.fromEntries(
    Object.entries(metrics).map(([name, list]) => [name, quantiles(list)]),
  )
  assert.deepEqual(summary, data.summary)
  return {
    ...base,
    history,
    summary,
    counts,
    worst,
    peakEstimatedBytes: Math.max(...peaks),
    submissions: seen.size,
    timerPass: counts.later.valid >= 114,
  }
}

export function compare(a, b, mode) {
  assert.equal(a.extent, 'full')
  assert.equal(b.extent, 'full')
  assert.equal(a.browser, b.browser)
  assert.equal(a.api, b.api)
  assert.deepEqual(a.adapter, b.adapter)
  assert.notEqual(a.key.session, b.key.session)
  assert.notEqual(a.key.run, b.key.run)
  assert.equal(a.config.width, b.config.width)
  assert.equal(a.config.height, b.config.height)
  if (mode === 'code') {
    assert.deepEqual(a.config, b.config)
    assert.equal(a.history, b.history)
  } else {
    assert.equal(mode, 'settings')
    assert.equal(a.config.hz, 60)
    assert.equal(a.config.parts, 1)
    const variables = ['hz', 'parts', 'probeSize']
    const keys = new Set([...Object.keys(a.config), ...Object.keys(b.config)])
    const changed = [...keys].filter((k) => a.config[k] !== b.config[k])
    assert.equal(changed.length, 1)
    assert(variables.includes(changed[0]))
  }
  const x = a.summary['later.idleMs'],
    y = b.summary['later.idleMs']
  const gain = ((x.p50 - y.p50) * 100) / x.p50
  const tail = ((y.p95 - x.p95) * 100) / x.p95
  return {
    api: a.api,
    A: a.file,
    B: b.file,
    gain,
    tail,
    wallPass: gain >= 5 && tail <= 10,
    timerPass: a.timerPass && b.timerPass,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [a, b, mode] = process.argv.slice(2)
  console.log(JSON.stringify(b ? compare(audit(a), audit(b), mode) : audit(a), null, 2))
}
