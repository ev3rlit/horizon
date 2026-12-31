// Attribute delayed GPU queries to the issuing submission. A whole elapsed query
// bounds foreground work, but cannot stand in for the main or refresh pass time.
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hash, policies } from '../03/collect.mjs'
import { dist } from './ledger.mjs'

const work =
  /^(probes\.|lighting\.(filter|partial|reduce|publish|hitPartial|hitReduce|hitPublish|collectReceivers|readReceivers))/
const key = (epoch, n) => epoch + '/' + n
export function measureBounds(input) {
  const rows = input.raw?.rows ?? []
  const sent = new Map()
  const samples = new Map()
  let duplicates = 0,
    foreign = 0
  for (const r of rows) {
    const s = r.stats
    const id = key(s.epoch, s.submitted)
    assert(!sent.has(id), 'submission collision')
    sent.set(id, r)
    const t = s.timing
    if (!t || t.submission == null || t.gpu == null) continue
    assert(t.gpu >= 0 && Number.isFinite(t.gpu), 'GPU clock')
    const from = key(t.deviceGeneration, t.submission)
    if (t.deviceGeneration !== s.epoch || !sent.has(from)) {
      foreign++
      continue
    }
    if (samples.has(from)) {
      assert.equal(samples.get(from).gpu, t.gpu, 'changing sample')
      duplicates++
      continue
    }
    samples.set(from, {
      gpu: t.gpu,
      lag: s.submitted - t.submission,
      wholeOnly: t.passes.every((p) => p.milliseconds == null),
      withWork: t.passes.some((p) => work.test(p.label)),
    })
  }
  const isRequested = (r) => r.stats.pipeline === policies[input.requested]
  const active = rows.filter(isRequested)
  const selected = active.filter((r) => input.requested !== 'V' || r.stats.virtual?.selection)
  const issued = selected.map(({ stats: s }) => samples.get(key(s.epoch, s.submitted))).filter(Boolean)
  const demand = selected.filter((r) => r.stats.demanded > 0)
  const first = (f) => {
    const item = rows.find(f)
    return item
      ? {
          submission: item.stats.submitted,
          fromStartMs: item.submit - input.raw.start,
          completionMs: item.done == null ? null : item.done - input.raw.start,
        }
      : null
  }
  const guard = demand.filter((r) => r.stats.budget?.timer)
  const charged = selected.filter((r) => r.stats.admitted > 0)
  const isolated = selected.filter((r) => r.stats.budget?.basis === 'foreground-only')
  const credits = new Set()
  for (const r of charged) {
    const { budget: b, admitted, epoch, submitted } = r.stats
    assert(
      b.allowed > 0 &&
        b.mainMs >= 0 &&
        b.mainMs < 14 &&
        b.availableMs <= Math.min(2, 14 - b.mainMs) + 1e-7,
    )
    assert(b.timer || admitted === 1, 'single-use fallback')
    if (b.basis !== 'foreground-only') continue
    assert.equal(admitted, 1)
    assert.equal(b.allowed, 1)
    assert.equal(b.timer, true)
    const prior = sent.get(key(epoch, submitted - 1))?.stats
    const t = prior?.timing
    assert(t && t.deviceGeneration === epoch && t.submission != null, 'missing foreground sample')
    const source = key(epoch, t.submission)
    const proof = samples.get(source)
    assert(proof && proof.wholeOnly && !proof.withWork && proof.gpu <= b.mainMs, 'mixed or low bound')
    assert(
      proof.lag >= 0 && proof.lag <= 2 && prior.submitted === t.submission + proof.lag,
      'late or repeated source',
    )
    for (const name of ['present', 'lighting.observeSurface', 'lighting.ambient'])
      assert(
        t.passes.some((p) => p.label === name),
        'no full foreground',
      )
    assert(!t.passes.some((p) => p.label.startsWith('lighting.layer')), 'diagnostics included')
    assert(!credits.has(source), 'double credit')
    credits.add(source)
  }
  return {
    valid:
      input.errors.length === 0 && rows.length === 2880 && rows.every((r) => Number.isFinite(r.done)),
    input: rows.length,
    active: active.length,
    selected: selected.length,
    firstActive: first(isRequested),
    firstSelected: first((r) => r.stats.virtual?.selection),
    firstDemand: first((r) => r.stats.demanded),
    firstAllowed: first((r) => r.stats.admitted),
    firstBank: first((r) => r.stats.support > 0),
    noTimer: demand.length - guard.length,
    timer: guard.length,
    whole: issued.filter((r) => r.wholeOnly).length,
    requestQueries: issued.length,
    duplicates,
    foreign,
    ms: dist(issued.map((r) => r.gpu)),
    lag: dist(issued.map((r) => r.lag)),
    withWork: dist(issued.filter((r) => r.withWork).map((r) => r.gpu)),
    noWork: dist(issued.filter((r) => !r.withWork).map((r) => r.gpu)),
    admittedFrames: charged.length,
    isolated: {
      frames: isolated.length,
      credits: credits.size,
      p95: dist(isolated.map((r) => r.stats.budget.mainMs)).p95,
    },
    publications: selected.reduce((n, r, i) => {
      const previous = selected[i - 1]?.stats
      const latest = r.stats.published ?? 0
      const start = previous?.epoch === r.stats.epoch ? (previous.published ?? 0) : 0
      return n + (latest >= start ? latest - start : latest)
    }, 0),
    steps: charged.reduce((n, r) => n + r.stats.admitted, 0),
    sentOver14: issued.filter((r) => r.gpu >= 14).length,
    decisions: Object.fromEntries(
      ['ready', 'unmeasured', 'queue', 'foreground', 'estimate', 'disabled', 'invalid'].map((k) => [
        k,
        demand.filter((r) => r.stats.budget?.reason === k).length,
      ]),
    ),
    guarded: dist(guard.map((r) => r.stats.budget.mainMs)),
    noTimeGate: dist(demand.filter((r) => !r.stats.budget?.timer).map((r) => r.stats.budget?.mainMs)),
    boundFrames: selected.filter((r) => r.stats.support > 0).length,
    encode: dist(selected.map((r) => r.submit - r.ready)),
    queueCompletion: dist(selected.filter((r) => Number.isFinite(r.done)).map((r) => r.done - r.submit)),
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const label of process.argv.slice(2)) {
    const path = join(import.meta.dirname, 'raw', label),
      out = join(import.meta.dirname, 'reports')
    mkdirSync(out, { recursive: true })
    const records = []
    for (const file of readdirSync(path)
      .filter((f) => f.endsWith('.json.gz'))
      .sort()) {
      const buf = readFileSync(join(path, file))
      const data = JSON.parse(gunzipSync(buf))
      const { api, view, trial, build, requested, errors } = data
      const item = {
        file,
        sha256: hash(buf),
        api,
        view,
        trial,
        build,
        requested,
        errors,
        ...measureBounds(data),
      }
      records.push(item)
      if (view.endsWith('-fhd') && api === 'webgl2')
        console.log(
          label,
          view,
          trial,
          requested,
          item.valid,
          item.selected,
          item.whole,
          item.ms.p50,
          item.noWork.p50,
          item.admittedFrames,
          item.boundFrames,
        )
    }
    writeFileSync(join(out, label + '-bounds.json'), JSON.stringify(records, null, 2) + '\n')
  }
}
