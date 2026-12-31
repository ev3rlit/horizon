// Validate native runs one session at a time. Keep incomplete and fallback runs visible.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collect, fixture, hash } from '../03/collect.mjs'
import { unionLength } from '../../../../../../packages/rendering/src/device/shared/timing.ts'

export function dist(values) {
  const x = values.filter(Number.isFinite).sort((a, b) => a - b)
  return {
    n: x.length,
    p50: x[Math.ceil(x.length * 0.5) - 1] ?? null,
    p95: x[Math.ceil(x.length * 0.95) - 1] ?? null,
    max: x.at(-1) ?? null,
  }
}
const peak = (items, key) => dist(items.map(key)).max
const counts = (values) =>
  values.reduce((o, v) => {
    o[v] = (o[v] ?? 0) + 1
    return o
  }, {})
const ran = (s, re) => s.steps?.some((id) => re.test(id))
const gates = {
  selected: (s) => !!s.virtual?.selection,
  observe: (s) => ran(s, /^lighting\.observeSurface$/),
  read: (s) => ran(s, /^lighting\.readReceivers$/),
  candidates: (s) => s.virtual?.candidates > 0,
  requests: (s) => s.demanded > 0,
  admit: (s) => s.admitted > 0,
  faces: (s) => ran(s, /^probes\.face/),
  projection: (s) => ran(s, /^lighting\.partial$/),
  atlas: (s) => ran(s, /^lighting\.publish$/),
  filter: (s) => ran(s, /^lighting\.filter/),
  published: (s) => s.published > 0,
  bound: (s) => s.support > 0,
  resolve: (s) => !!s.proof?.resolvePass,
}
const stages = {
  observe: /^lighting\.observeSurface$/,
  collect: /^lighting\.(collect|read)Receivers$/,
  capture: /^probes\./,
  projection: /^lighting\.(partial|reduce|publish|hit)/,
  filter: /^lighting\.filter/,
  resolve: /^lighting\.ambient$/,
}
export function profile(raw) {
  const rows = raw?.rows ?? []
  const events = Object.fromEntries(
    Object.entries(gates).map(([name, test]) => {
      const hits = rows.filter((r) => test(r.stats))
      return [
        name,
        {
          n: hits.length,
          first: hits.length ? [hits[0].stats.submitted, hits[0].submit - raw.start] : null,
        },
      ]
    }),
  )
  const timing = new Map()
  for (const { stats: s } of rows) {
    const t = s.timing
    if (t?.deviceGeneration === s.epoch && t?.submission != null && t.gpu != null)
      timing.set(s.epoch + '.' + t.submission, t)
  }
  const stageTimes = Object.fromEntries(
    Object.entries(stages).map(([stage, re]) => {
      const times = rows.map(({ stats: s }) => {
        if (!ran(s, re)) return null
        const values = timing
          .get(s.epoch + '.' + s.submitted)
          ?.passes?.filter((p) => p.milliseconds != null && re.test(p.label))
        return values?.length ? unionLength(values) : null
      })
      return [stage, dist(times)]
    }),
  )
  return { events, stageTimes }
}

export function summarize(data) {
  const {
    run,
    view,
    requested,
    api,
    trial,
    host,
    build,
    system,
    chrome,
    adapter,
    at,
    admittedAt,
    end,
    raw,
  } = data
  const meta = {
    run,
    view,
    requested,
    api,
    trial,
    host,
    build,
    system,
    chrome,
    adapter,
    at,
    admittedAt,
    end,
    rows: raw?.rows?.length ?? 0,
    errors: [...data.errors],
    status: raw?.status ?? null,
    display: 'unknown',
  }
  let result
  try {
    assert.deepEqual(data.errors, [])
    assert.equal(raw?.frames, 720)
    assert.equal(system.scale, 1)
    assert(admittedAt && Date.parse(end) - Date.parse(admittedAt) <= 90000, 'duration')
    result = collect(data)
    assert(result.full)
  } catch (err) {
    if (!meta.errors.length) meta.errors.push(String(err).slice(0, 450))
  }
  const valid = !!result?.full && !meta.errors.length
  const profileData = profile(raw)
  const phases = fixture.segments.map((name, i) => {
    const rows = (raw?.rows ?? []).filter((r) => r.segment === name)
    const stats = rows.map((r) => r.stats)
    const ok = valid ? result.phases[i] : undefined
    const measured = ok ? result.summary.segments[i] : null
    const done = rows.filter((r) => Number.isFinite(r.done))
    const gpum = ok ? dist(ok.rows.map((r) => r.mainMs)) : null
    const gpuu = ok ? dist(ok.rows.map((r) => r.updateMs)) : null
    const stages = stats
      .flatMap((s) => s.steps ?? [])
      .filter((v) =>
        /^(probes\.face|lighting\.(collect|read|publish|filter|partial|reduce|observe|ambient))/.test(v),
      )
    return {
      name,
      rows: rows.length,
      done: done.length,
      completion: ok?.completion ?? null,
      fps: measured?.completed.fps ?? null,
      p95Ms: measured?.completed.p95 ?? null,
      ties: measured?.completed.ties ?? null,
      main: gpum,
      update: gpuu,
      mainStatus: ok?.main ?? 'unknown',
      updateStatus: ok?.update ?? 'unknown',
      firstCompleteMs: done.length ? done[0].done - rows[0].input : null,
      timingPending: stats.filter((s) => s.pendingSelection).length,
      used: counts(stats.map((s) => s.pipeline)),
      budget: counts(stats.map((s) => s.budget?.reason ?? 'off')),
      effective: stats.filter((s) => s.admitted > 0).length,
      stages: counts(stages),
      peakSupportRows: peak(stats, (s) => s.support),
      bound: stats.filter((s) => s.support > 0).length,
      allocated: peak(stats, (s) => s.allocatedBytes),
      virtualPeak: peak(stats, (s) => s.virtual?.peakBytes),
      shared: peak(stats, (s) => s.virtual?.sharedBytes),
      publishedTotal: peak(stats, (s) => s.published),
      last: stats.at(-1)?.virtual ?? null,
      claims: dist(stats.map((s) => s.virtual?.requests)),
      cpuEncode: dist(rows.map((r) => r.submit - r.ready)),
      observed: dist(stats.map((s) => s.virtual?.observed)),
      deferred: dist(stats.map((s) => s.virtual?.deferredPixels)),
      reason: stats.at(-1)?.reasons ?? null,
    }
  })
  return {
    ...meta,
    valid,
    strict: valid ? result.strictPolicy : null,
    first: valid ? result.summary.first : null,
    transition: valid ? result.transition : null,
    ...profileData,
    phases,
  }
}

function runLedger(label) {
  const source = join(import.meta.dirname, 'raw', label)
  const out = join(import.meta.dirname, 'timing', label)
  mkdirSync(out, { recursive: true })
  const items = []
  for (const file of readdirSync(source)
    .filter((f) => f.endsWith('.json.gz'))
    .sort()) {
    const data = readFileSync(join(source, file))
    const digest = hash(data)
    const target = join(out, file.replace('.json.gz', '.json'))
    const row = existsSync(target) ? JSON.parse(readFileSync(target)) : null
    if (row) assert.equal(row.sha256, digest)
    const report = row ?? { file, sha256: digest, ...summarize(JSON.parse(gunzipSync(data))) }
    if (!row) writeFileSync(target, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
    items.push(report)
  }
  const table = []
  const unique = new Set()
  for (const x of items) {
    const key = [x.host, x.view, x.requested, x.trial, x.api].join('/')
    assert(!unique.has(key))
    unique.add(key)
    for (const y of x.phases)
      table.push([
        x.host,
        x.view,
        x.requested,
        x.trial,
        x.api,
        x.valid,
        x.strict,
        y.name,
        y.done,
        y.fps,
        y.p95Ms,
        y.completion,
        y.main?.p95,
        y.main?.n,
        y.update?.p95,
        y.update?.n,
        y.timingPending,
        y.effective,
        y.publishedTotal,
        y.bound,
        y.peakSupportRows,
        y.budget.foreground ?? 0,
        y.virtualPeak,
        y.allocated,
        x.events.selected.first?.[1],
        x.events.bound.first?.[1],
        x.first?.doneMs,
        x.display,
      ])
  }
  const header =
    'host,view,policy,trial,api,valid,strict,phase,done,fps,p95Ms,completion,mainP95Ms,mainN,updateP95Ms,updateN,pending,admittedFrames,publishedCumulative,boundFrames,peakRows,foreground,virtualPeak,allocated,firstSelectionMs,firstBoundMs,firstDoneMs,display'
  writeFileSync(
    join(out, 'summary.csv'),
    header + '\n' + table.map((r) => r.join(',')).join('\n') + '\n',
  )
  console.log(
    label,
    'sessions',
    items.length,
    'valid',
    items.filter((r) => r.valid).length,
    'rows',
    items.reduce((n, r) => n + (r.valid ? r.rows : 0), 0),
    'rejections',
    counts(items.filter((r) => !r.valid).map((r) => r.errors[0]?.slice(0, 80))),
  )
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  for (const label of process.argv.slice(2)) runLedger(label)
