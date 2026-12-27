/** Recompute 04 from raw logs. This command never opens a device or replays a workload. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  verifyCPU,
  verifyGPU,
  verifySamples,
} from '../docs/features/motion-deformation/performance.check.mjs'
import { timeline } from './reference/motion-timeline.mjs'
const root = 'artifacts/motion-04/'
const read = (path) => readFileSync(root + path, 'utf8')
const json = (path) => JSON.parse(read(path))
const hash = (data) => createHash('sha256').update(data).digest('hex')
const samplesBySource = new Map()
function saveSeries(sha256, rows, gpu) {
  const elapsedNs = rows.map((r) => Math.round(r.ms * 1e6))
  const uploads = []
  if (gpu) {
    for (const r of rows) {
      const last = uploads.at(-1)
      if (last && last[1] === r.upload.bytes) last[0]++
      else uploads.push([1, r.upload.bytes])
    }
  }
  assert(!samplesBySource.has(sha256))
  samplesBySource.set(sha256, { sha256, firstTick: rows[0].tick, elapsedNs, uploads })
}
function rows(path) {
  const content = read(path + '.jsonl')
  const done = json(path + '.done.json')
  assert.equal(done.sha256, hash(content), path)
  return content
    .trim()
    .split('\n')
    .map((r) => JSON.parse(r))
}
function p95(list) {
  assert(list.length === 1200 || list.length === 240)
  assert(list.every((x) => x > 0 && Number.isFinite(x)))
  return list.toSorted((a, b) => a - b)[list.length * 0.95 - 1]
}
function cpu() {
  const names = ['baseline', 'candidate1'],
    keys = ['D2', 'D3', 'D5']
  const machine = json('cpu/machine.json')
  const sources = names.map((name) => json('cpu/' + name + '.files.json'))
  assert.deepEqual(Object.keys(sources[0]), Object.keys(sources[1]))
  const changed = Object.keys(sources[0]).filter((k) => sources[0][k] !== sources[1][k])
  const output = {},
    records = []
  assert.equal(readdirSync(root + 'cpu').filter((f) => f.endsWith('.start.json')).length, 18)
  for (const name of names)
    for (const round of [1, 2, 3])
      for (const key of keys) {
        const path = 'cpu/' + [name, round, key].join('-')
        const start = json(path + '.start.json')
        assert.deepEqual(start.env, machine)
        assert.deepEqual([start.v, start.r, start.c], [name, round, key])
        const data = rows(path)
        assert.equal(data.length, 1320)
        data.forEach((r, i) => {
          assert.equal(r.tick, i)
          assert(r.error >= 0 && r.error <= 0.0001)
          assert.match(r.digest, /^[0-9a-f]{64}$/)
        })
        const chain = hash(data.map((r) => r.digest).join('\n'))
        output[key] ??= chain
        assert.equal(output[key], chain)
        const values = data.slice(120).map((s) => s.ms)
        const done = json(path + '.done.json')
        assert.equal(p95(values), done.p95)
        saveSeries(done.sha256, data.slice(120), false)
        records.push({
          name,
          round,
          key,
          p95: done.p95,
          error: Math.max(...data.map((r) => r.error)),
          sha256: done.sha256,
        })
      }
  return {
    machine,
    changed: changed.map((path) => ({ path, before: sources[0][path], after: sources[1][path] })),
    output,
    records,
  }
}
const evidence = { cpu: cpu() }
verifyCPU(evidence.cpu)
// Cross-check GPU time in integer ns with a sweep over every boundary.
// A null observation must never be promoted by this independent audit.
function checkClock(frame) {
  const { individual, gpu } = frame.timing
  if (individual.length === 1) assert.equal(gpu, individual[0].gpu)
  const points = []
  for (const item of individual) {
    if (item.gpu === null) {
      assert.equal(gpu, null)
      continue
    }
    if (item.elapsed) {
      assert.equal(item.gpu, item.elapsed.nanoseconds / 1e6)
      if (individual.length > 1) assert.equal(gpu, null)
      continue
    }
    const origin = BigInt(item.originNs)
    assert(origin > 0n && origin <= 0xffffffffffffffffn)
    for (const { milliseconds, begin, end } of item.passes) {
      if (milliseconds === null) continue
      assert(0 <= begin && begin <= end && end <= frame.completionMs + 0.35)
      assert(Math.abs(milliseconds - (end - begin)) < 1e-8)
      points.push(
        [origin + BigInt(Math.round(begin * 1e6)), 1],
        [origin + BigInt(Math.round(end * 1e6)), -1],
      )
    }
  }
  if (gpu === null || !points.length) return
  points.sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1))
  let active = 0,
    last = points[0][0],
    total = 0n
  for (const [now, delta] of points) {
    if (active) total += now - last
    active += delta
    last = now
  }
  assert.equal(active, 0)
  assert(Math.abs(Number(total) / 1e6 - gpu) < 1e-8)
}
function counts(samples) {
  const totals = {}
  for (const value of samples) {
    const key = value.missing ?? 'valid'
    assert.equal(!!value.missing, value.gpu === null)
    if (!value.missing) assert(Number.isFinite(value.gpu) && value.gpu >= 0)
    totals[key] = (totals[key] ?? 0) + 1
  }
  return totals
}
// Keep the original day samples. A result above either independent bound
// is diagnostic only, even when a later collection makes it look plausible.
function diagnosticRows(day) {
  return day.flatMap((d) =>
    d.timings.flatMap((t, tick) =>
      t.individual.map((r) => {
        const { submission, elapsed, missing } = r
        const base = { scene: d.name, length: d.count, tick, submission }
        if (!elapsed) return { ...base, missing }
        const { nanoseconds, passCount, collectionMs, completionMs, rejectedAt } = elapsed
        const value = nanoseconds / 1e6
        assert(Number.isSafeInteger(nanoseconds) && nanoseconds >= 0 && passCount > 0)
        assert.equal(
          rejectedAt,
          value > collectionMs + 0.35 ? 'query' : value > completionMs + 0.35 ? 'completion' : null,
        )
        assert.equal(r.gpu, rejectedAt ? null : value)
        return { ...base, ...elapsed }
      }),
    ),
  )
}
function gpuRun(record, session, stop) {
  const path = 'gpu/' + record.name
  const frames = stop
    ? read(path + '.jsonl')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : rows(path)
  const start = json(path + '.start.json')
  const done = stop ? null : json(path + '.done.json')
  assert.deepEqual(start.key, session.key)
  assert.equal(start.bundle, session.bundle)
  const { name, api, stage, round, config } = record
  assert.deepEqual(start.job, { name, api, stage, round, config })
  if (stop) {
    assert(!stop.finished && !stop.passed && !stop.pending)
    assert.equal(stop.current, name)
    assert.equal(stop.used, start.generation)
    assert.deepEqual(stop.last, ['gridFrame', frames.length - 1])
    assert.deepEqual(stop.resources, frames.at(-1).resources)
    assert.equal(stop.error, 'Error: missing frame ' + [name, frames.length - 1])
    assert(frames.length > 1 && frames.length < 241)
  } else {
    assert.deepEqual(done.summary, record)
    assert.equal(frames.length, 241)
    assert.deepEqual(done.setup.size, [1280, 720])
    for (const label of ['textures', 'buffers', 'framebuffers', 'programs', 'vertexArrays'])
      assert.equal(done.closed.resources[label] ?? 0, 0)
  }
  const samples = frames.slice(1)
  saveSeries(done?.sha256 ?? hash(read(path + '.jsonl')), samples, true)
  if (record.stage === 'indexed') {
    if (done) assert(done.setup.layoutMs > 0 && Number.isFinite(done.setup.layoutMs))
    const layoutBytes = 4096 * (4 + 12 + 16) + 23814 * (4 + 4)
    assert(frames.every((f) => f.views.every((v) => v.layoutBytes === layoutBytes)))
  }
  const totals = {}
  let last = 0,
    bytes = 0
  for (const [t, frame] of frames.entries()) {
    assert.equal(t, frame.tick)
    assert(frame.contact >= 0 && frame.contact <= 0.001)
    assert.equal(frame.views.length, config.views)
    assert.equal(frame.accepted.length, config.views)
    assert.equal(frame.timing.individual.length, config.views)
    assert(frame.ms > 0 && frame.completionMs >= frame.ms && frame.completionMs <= 15000)
    assert(frame.prepare >= 0 && frame.submission >= 0)
    assert.equal(frame.retained.views, config.views)
    assert(frame.retained.historyBytes > 0)
    assert.equal(frame.retained.groups, stop && t === samples.length ? 1 : 0)
    assert(Math.abs(frame.ms - frame.prepare - frame.submission) < 1e-5)
    checkClock(frame)
    assert(Object.values(frame.timing.anomalies).every((n) => n === 0))
    for (const [i, view] of frame.views.entries()) {
      const stamp = frame.timing.individual[i]
      const accepted = frame.accepted[i]
      assert.equal(view.id, 'eye' + i)
      assert.equal(view.quality.id, view.id)
      assert(!['lost', 'replaced', 'identity'].includes(stamp.missing))
      assert.equal(stamp.view, view.id)
      assert.equal(accepted.view, view.id)
      assert.equal(accepted.submission, stamp.submission)
      assert(stamp.submission > last)
      last = stamp.submission
      for (const key of ['run', 'session', 'generation']) assert.equal(stamp[key], start.key[key])
      assert.equal(stamp.seq, t)
      assert.equal(stamp.order, i)
      assert.equal(stamp.displayGeneration, start.generation)
      assert.equal(view.history, t === 0 ? 0 : 1)
      assert.equal(view.shadow, 1)
      assert.equal(view.route, config.path)
      const q = view.quality
      assert.equal(q.badSigns, 0)
      assert(q.reactive >= 0 && q.reactive <= 1 / 255)
      assert(
        q.error >= 0 &&
          q.error <= 1e-4 &&
          q.history >= 0 &&
          q.history <= 1e-4 &&
          q.uv >= 0 &&
          q.uv <= 1e-5,
      )
      for (const mask of [q.body, q.shadow])
        assert(mask.miss === 0 && mask.stale === 0 && mask.interior > 0)
      if (stamp.elapsed) {
        const { nanoseconds, collectionMs, completionMs, rejectedAt } = stamp.elapsed
        assert(Number.isSafeInteger(nanoseconds) && nanoseconds >= 0)
        assert.equal(
          rejectedAt,
          nanoseconds / 1e6 > collectionMs + 0.35
            ? 'query'
            : nanoseconds / 1e6 > completionMs + 0.35
              ? 'completion'
              : null,
        )
      }
    }
    let size = 0
    for (const [label, n] of Object.entries(frame.upload.native)) {
      assert(Number.isSafeInteger(n) && n >= 0)
      if (label.startsWith('scene.') && label !== 'scene.surfaces' && label !== 'scene.lights') {
        size += n
        if (t) totals[label] = (totals[label] ?? 0) + n
      }
    }
    if (!t) continue
    assert(size > 0)
    assert.equal(size, frame.upload.bytes)
    for (const label of [
      'scene.vertices',
      'scene.indices',
      'scene.deformations',
      'scene.vertexOperands',
    ]) {
      const src = frame.upload.source[label] ?? 0
      const actual = frame.upload.native[label] ?? 0
      const mirrored = api === 'webgl2' && ['scene.vertices', 'scene.indices'].includes(label)
      assert.equal(actual, mirrored ? 2 * src : src)
      if (label !== 'scene.vertexOperands' || stage !== 'cpu') assert(src > 0)
    }
    bytes += size
  }
  if (stop) {
    const details = (f) => ({
      tick: f.tick,
      ms: f.ms,
      completionMs: f.completionMs,
      bytes: f.upload.bytes,
      accepted: f.accepted,
      retained: f.retained,
      quality: f.views.map((v) => v.quality),
    })
    return {
      ...start.job,
      generation: start.generation,
      key: start.key,
      reason: 'pending-retention-at-snapshot',
      error: stop.error,
      priorJob: stop.completed,
      lastNormal: details(frames.at(-2)),
      lastReturned: details(frames.at(-1)),
      resources: stop.resources,
      ticks: samples.length,
      bytes,
      transfers: totals,
      missing: 240 - samples.length,
      startSha256: hash(read(path + '.start.json')),
      sha256: hash(read(path + '.jsonl')),
    }
  }
  assert.equal(bytes, record.bytes)
  const rawP95 = p95(samples.map((f) => f.ms))
  assert.equal(rawP95, record.ms)
  for (const part of ['prepare', 'submission', 'completion'])
    assert.equal(p95(samples.map((f) => f[part === 'completion' ? 'completionMs' : part])), record[part])
  assert.equal(Math.max(...samples.map((f) => f.retained.historyBytes)), record.historyBytes)
  assert.equal(Math.max(...samples.map((f) => f.retained.bytes)), record.retained)
  assert.equal(Math.max(...samples.map((f) => f.contact)), record.contact)
  for (const key of ['error', 'history', 'uv'])
    assert.equal(Math.max(...samples.flatMap((f) => f.views.map((v) => v.quality[key]))), record[key])
  assert.deepEqual(counts(samples.map((f) => f.timing)), record.group)
  assert.deepEqual(counts(samples.flatMap((f) => f.timing.individual)), record.queries)
  assert(Object.values(done.closed.usage).every((n) => n === 0))
  const { source, native, initialization, ...values } = record
  const checked = samples.flatMap((f) => f.views.map((v) => v.quality))
  const queries = samples.flatMap((f) => f.timing.individual)
  const masks = checked.flatMap((q) => [q.body, q.shadow])
  return {
    ...values,
    generation: start.generation,
    setupBytes: done.setup.setup.bytes,
    ...(record.stage === 'indexed' && {
      layoutMs: done.setup.layoutMs,
      layoutBytes: frames[0].views[0].layoutBytes,
    }),
    initialBytes: initialization.bytes,
    transfers: totals,
    ...(record.api === 'webgl2' && {
      passCounts: [...new Set(queries.flatMap((t) => (t.elapsed ? [t.elapsed.passCount] : [])))],
    }),
    sha256: done.sha256,
    quality: {
      eyes: checked.length,
      miss: masks.reduce((a, m) => a + m.miss, 0),
      stale: masks.reduce((a, m) => a + m.stale, 0),
      signs: checked.reduce((a, q) => a + q.badSigns, 0),
      reactive: Math.max(...checked.map((q) => q.reactive)),
    },
  }
}
function gpu() {
  const report = json('gpu/report.json')
  const { used, complete, limit, summaries, partial } = report
  assert.equal(limit, 72)
  assert.equal(used, complete + partial.length)
  assert(partial.length <= 1)
  assert.equal(complete, summaries.length)
  const files = readdirSync(root + 'gpu')
  const names = summaries.map((s) => s.name)
  for (const suffix of ['.start.json', '.done.json', '.jsonl']) {
    const expected = suffix === '.done.json' ? names : [...names, ...partial]
    assert.deepEqual(
      files.filter((p) => p.endsWith(suffix)).sort(),
      expected.map((s) => s + suffix).sort(),
    )
  }
  const sessions = []
  let interruption
  for (const api of ['webgpu', 'webgl2']) {
    for (const stage of ['cpu', 'vertex', 'indexed']) {
      const prefix = 'gpu/' + api + '-' + stage
      if (!files.includes(api + '-' + stage + '.guard.json')) continue
      const guard = json(prefix + '.guard.json')
      const { device, browser, bundle, environment, passed, finished, diagnostic, charged } = guard
      assert(!device.adapter.fallback && device.isolated)
      assert.deepEqual([guard.api, guard.stage, guard.id], [api, stage, device.key.run])
      assert.deepEqual(
        { power: environment, browser, adapter: device.adapter, api, features: device.features },
        json('gpu/' + api + '.machine.json'),
      )
      const proof = json('gpu/record-' + bundle + '.json')
      assert(proof.release && proof.fingerprintOf === bundle)
      assert.equal(proof.results.filter((r) => r.config.path === stage).length, 8)
      if (passed) {
        assert(finished.stats.buffers === 0 && finished.stats.textures === 0)
        assert(finished.anomalies.every((row) => Object.values(row).every((v) => !v)))
        assert.equal(guard.used, charged + 12)
        assert(!guard.error && !guard.current && !guard.pending)
      } else {
        assert(!interruption)
        assert.deepEqual(partial, [guard.current])
        const record = json('gpu/' + guard.current + '.start.json').job
        interruption = gpuRun(record, { key: device.key, bundle }, guard)
      }
      const { day, probes } = json(prefix + '-day.json')
      assert.deepEqual(
        probes.map((p) => p.name),
        ['field', 'sky', 'cells'],
      )
      assert.deepEqual(
        day.map((d) => [d.name, d.count]),
        [
          ['base', 1],
          ['base', 7],
          ['half', 31],
          ['base', 31],
          ['base720', 1],
        ],
      )
      const inputs = day.flatMap((d) => d.timings.flatMap((t) => t.individual))
      assert.equal(inputs.length, 71)
      const range = inputs.filter((t) => t.elapsed?.rejectedAt === 'query')
      const both = range.filter((t) => t.elapsed.nanoseconds / 1e6 > t.elapsed.completionMs + 0.35)
      sessions.push({
        api,
        stage,
        browser,
        bundle,
        environment,
        key: device.key,
        adapter: device.adapter,
        charged,
        used: guard.used,
        passed,
        stats: finished?.stats ?? null,
        guardSha256: hash(read(prefix + '.guard.json')),
        day: counts(inputs),
        daySha256: hash(read(prefix + '-day.json')),
        ...(api === 'webgl2' && { elapsed: diagnosticRows(day) }),
        queryRange: range.length,
        exceededBoth: both.length,
        ...(diagnostic?.control && { control: diagnostic.control }),
        ...(diagnostic?.trace?.status === 0 && { metal: json('gpu/metal.json') }),
      })
    }
  }
  return {
    used,
    limit,
    sessions: sessions.sort((a, b) => a.charged - b.charged),
    interruption: interruption ?? null,
    decisions: report.decisions,
    records: summaries.map((r) =>
      gpuRun(
        r,
        sessions.find((s) => r.api === s.api && r.stage === s.stage),
      ),
    ),
  }
}
if (process.argv[2] === 'cpu') {
  writeFileSync(root + 'cpu-evidence.json', JSON.stringify(evidence.cpu, null, 2) + '\n')
  console.log('CPU records checked', evidence.cpu.records.length)
} else {
  evidence.gpu = gpu()
  const path = 'docs/features/motion-deformation/performance-evidence.json'
  const series = 'docs/features/motion-deformation/performance-samples.jsonl'
  const trials = [...evidence.cpu.records, ...evidence.gpu.records]
  if (evidence.gpu.interruption) trials.push(evidence.gpu.interruption)
  trials.sort((a, b) => (a.generation ?? 0) - (b.generation ?? 0))
  assert.equal(trials.length, samplesBySource.size)
  const text = trials
    .map(
      (r) =>
        JSON.stringify({
          trial: r.api ? r.name : [r.name, r.round, r.key].join('-'),
          ...samplesBySource.get(r.sha256),
        }) + '\n',
    )
    .join('')
  evidence.samplesSha256 = hash(text)
  verifySamples(evidence, text)
  const chart = 'docs/features/motion-deformation/metal-timeline.svg'
  const session = evidence.gpu.sessions.find((s) => s.metal)
  if (process.argv[2] !== 'review') verifyGPU(evidence.gpu)
  if (process.argv[2] === 'write') {
    assert(evidence.gpu.records.length >= 48, 'Missing baseline or first candidate')
    writeFileSync(path, JSON.stringify(evidence, null, 2) + '\n')
    writeFileSync(series, text)
    writeFileSync(chart, timeline(session))
  } else if (process.argv[2] !== 'review') {
    assert.deepEqual(evidence, JSON.parse(readFileSync(path, 'utf8')))
    assert.equal(readFileSync(series, 'utf8').replaceAll('\r\n', '\n'), text)
    assert.equal(timeline(session), readFileSync(chart, 'utf8'))
  }
  console.log(
    'Raw runs checked, CPU and GPU respectively',
    evidence.cpu.records.length,
    evidence.gpu.records.length,
  )
}
