// A completed prefix is useful for ablation. It can never pass the 288-interval test.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { read } from './metrics.mjs'

const shots = read('native').views
const { clip } = read('shots')
const { machine, budget } = read('criteria')
const hash = /^[0-9a-f]{64}$/
const roles = [
  'output.visibility',
  'output.samples',
  'output.primary',
  'output.lightGroups',
  'output.transport',
  'output.film',
  'output.guides',
  'output.temporal',
  'output.spatial',
]
const names = ['structure', 'desert', 'detail']
const modes = ['fixed', 'moving']
const apis = ['webgpu', 'webgl2']
const trials = budget.warmup + budget.runs
const budgetMs = 33.33
const prefix = 16

export function percentile(values, p = 0.95) {
  assert(values.length > 0 && values.every(Number.isFinite) && p > 0 && p <= 1)
  return values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]
}
export function distribution(values) {
  assert.equal(values.length, budget.runs)
  const [min, median, max] = values.toSorted((a, b) => a - b)
  assert(values.every(Number.isFinite))
  return { min, median, max }
}
export function timing(frames) {
  const read = (name, p = 0.5) =>
    percentile(
      frames.map((x) => x[name]),
      p,
    )
  const fields = ['host', 'queued', 'drain', 'copy', 'observe', 'latency', 'interval']
  return {
    count: frames.length,
    fps: (1000 * frames.length) / frames.reduce((sum, f) => sum + f.interval, 0),
    latencyP95: read('latency', 0.95),
    intervalP95: read('interval', 0.95),
    ...Object.fromEntries(fields.map((name) => [name, read(name)])),
    missedLatency: frames.filter((f) => f.latency > budgetMs).length,
    missedIntervals: frames.filter((f) => f.interval > budgetMs).length,
  }
}
export function verifyTrial(r) {
  const { api, index, policy, run, mode, frames, first, size, variant } = r
  assert(!r.failure)
  assert.deepEqual(r.errors, [])
  assert(!r.timer && variant === 'base' && modes.includes(mode) && apis.includes(api))
  assert.equal(r.motion, mode === 'moving')
  assert(Number.isInteger(index) && index >= 0 && index < (r.motion ? 2 : 3))
  assert.deepEqual(size, shots[index].size)
  assert(Math.min(...size) >= 1080 && Math.max(...size) >= 1920)
  assert(Number.isInteger(run) && run >= 0 && run < trials)
  assert.equal(r.begin, clip.first)
  assert.equal(r.count, clip.count)
  assert.equal(r.complete, frames.length === clip.count)
  assert(frames.length > 0 && frames.length <= clip.count)
  assert(r.durationMs > 0 && r.durationMs <= budget.deviceTimeoutS * 1000)
  assert(Number.isFinite(Date.parse(r.started)) && r.elapsedMs > 0 && r.elapsedMs <= r.durationMs)
  assert.equal(r.host.node, machine.node)
  assert.equal(r.host.chip, machine.cpu)
  assert.equal(r.host.bytes, machine.ramGiB * 2 ** 30)
  assert.equal(r.host.platform + '/' + r.host.arch, machine.arch)
  assert(r.device.includes(machine.gpu) && !/software|swiftshader|llvmpipe/i.test(r.device))
  assert(hash.test(r.bundle) && hash.test(r.source))
  assert.deepEqual(policy, {
    spp: 1,
    seed: 1306,
    maxBounces: 3,
    groups: { sky: 1, lights: 6, emitters: 1 },
    stable: true,
    motion: true,
    frames: 8,
    iterations: 3,
    hybrid: false,
    reuseDirect: false,
    reuseIndirect: false,
    nativeResolve: false,
    steps: roles,
  })
  const views = new Set()
  let elapsed = 0
  const pixels = size[0] * size[1]
  assert(r.image.bytes === pixels * 4 && r.image.hi - r.image.lo > 8 && hash.test(r.image.sha256))
  for (const [j, f] of [first, ...frames].entries()) {
    const { stats } = f
    assert.equal(f.frame, j === 0 ? null : j - 1)
    assert(hash.test(f.viewKey) && !views.has(f.viewKey))
    views.add(f.viewKey)
    assert.equal(f.paths, pixels)
    assert.equal(stats.historyFrames, Math.max(1, Math.min(j, policy.frames)))
    assert.equal(stats.readbackBytes, 0)
    assert.equal(stats.uploads, Number(!j))
    assert(j ? stats.builds === 0 : stats.builds > 0)
    assert.equal(stats.triangles, first.stats.triangles)
    assert(stats.triangles > 0 && stats.bytes > 0 && stats.submissions > 0)
    for (const v of [
      f.host,
      f.queued,
      f.drain,
      f.copy,
      f.observe,
      f.latency,
      f.interval,
      stats.submissionMs,
      stats.bindMs,
    ])
      assert(Number.isFinite(v) && v >= 0)
    assert(Math.abs(f.latency - f.queued - f.drain - f.copy - f.observe) < 0.01)
    assert(f.interval > 0 && f.interval + 0.01 >= f.host + f.latency)
    elapsed += f.interval
  }
  assert(elapsed <= r.elapsedMs + 0.01)
  return r
}
export function readTrials(dir) {
  return readdirSync(dir)
    .filter((name) => /^(fixed|moving)\.base\.\w+\.\d\.\d\.json$/.test(name))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name))))
}
export function unpack(path) {
  return JSON.parse(gunzipSync(readFileSync(path)))
}
function range(rows) {
  const groups = rows.map(timing)
  return Object.fromEntries(
    Object.keys(groups[0]).map((k) => [k, distribution(groups.map((r) => r[k]))]),
  )
}
function conditions(r) {
  const { api, host, chrome, driver, device, index, size, policy, motion, source, first } = r
  return {
    api,
    host,
    chrome,
    driver,
    device,
    index,
    size,
    policy,
    motion,
    source,
    view: first.viewKey,
    triangles: first.stats.triangles,
  }
}
export function sameWindows(a, b) {
  assert.deepEqual(conditions(a), conditions(b))
  const n = Math.min(a.frames.length, b.frames.length)
  for (let i = 0; i < n; i++) assert.equal(a.frames[i].viewKey, b.frames[i].viewKey)
}
export function summarize(data, baseline = data) {
  const grouped = new Map()
  const all = new Set()
  let bundle,
    environment,
    end = 0
  for (const r of data.toSorted((a, b) => Date.parse(a.started) - Date.parse(b.started))) {
    verifyTrial(r)
    const id = [r.mode, r.api, names[r.index]].join('.')
    if (!grouped.has(id)) grouped.set(id, [])
    const series = grouped.get(id)
    assert.equal(r.run, series.length)
    if (series.length) sameWindows(series[0], r)
    const spec = [r.host, r.chrome, r.driver, r.device]
    assert.deepEqual(spec, (environment ??= spec))
    assert.equal(r.bundle, (bundle ??= r.bundle))
    const start = Date.parse(r.started)
    assert(start + 2 >= end, 'Overlapping jobs')
    end = start + r.durationMs
    const key = id + '.' + r.run
    assert(!all.has(key))
    all.add(key)
    series.push(r)
  }
  const items = {}
  for (const mode of modes)
    for (const api of apis)
      for (const name of names.slice(0, mode === 'fixed' ? 3 : 2)) {
        const key = [mode, api, name].join('.')
        const rows = grouped.get(key) ?? []
        assert.equal(rows.length, trials, key + ' needs one warm-up and three observations')
        const r = rows[0]
        const ref = baseline
          .filter((t) => t.motion === r.motion && t.index === r.index && t.api === api)
          .sort((a, b) => a.run - b.run)
        assert.equal(ref.length, trials)
        rows.forEach((row, i) => sameWindows(ref[i], row))
        const measured = rows.slice(budget.warmup),
          prior = ref.slice(budget.warmup)
        const complete = measured.every((t) => t.complete)
        const paired = Math.min(...[...measured, ...prior].map((t) => t.frames.length))
        const cut = (g, n) => range(g.map((t) => t.frames.slice(0, n)))
        const before = cut(prior, paired),
          after = cut(measured, paired)
        const whole = complete ? cut(measured, clip.count) : null
        const early = Math.min(paired, prefix)
        const firstMs = distribution(measured.map((t) => t.first.interval))
        const peakBytes = Math.max(
          ...rows.map((t) => Math.max(t.first.stats.bytes, ...t.frames.map((f) => f.stats.bytes))),
        )
        const improve = (k) => 1 - after[k].median / before[k].median
        const sameEnds = rows.map((t, i) =>
          t.frames.length === ref[i].frames.length ? t.image.sha256 === ref[i].image.sha256 : null,
        )
        items[key] = {
          firstMs,
          peakBytes,
          frames: rows.map((t) => t.frames.length),
          sameEnds,
          sample: cut(measured, early),
          paired: {
            count: paired,
            before,
            after,
            reductionLatency: improve('latencyP95'),
            reductionInterval: improve('intervalP95'),
          },
          full: whole,
          complete,
          ready: firstMs.median <= budget.previewPrepareS * 1000,
          memory: peakBytes <= budget.previewResourceGiB * 2 ** 30,
          thirty:
            complete && whole.intervalP95.median <= budgetMs && whole.latencyP95.median <= budgetMs,
          // 15 misses already place the 274th order statistic beyond budget, even for a partial trial.
          impossible:
            measured.filter(
              (t) => timing(t.frames).missedIntervals > clip.count - Math.ceil(0.95 * clip.count),
            ).length >= 2,
        }
      }
  return {
    environment,
    bundle,
    attempts: data.length,
    observations: data.reduce((n, r) => n + r.frames.length, 0),
    items,
  }
}
