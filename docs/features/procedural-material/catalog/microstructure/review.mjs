// Paired descriptive statistics. Only the fixed observer issues a grade.
// Unknown reference channels stay null, including when both results are flat.
import assert from 'node:assert/strict'
import { inspectBands } from '../improvement/bands-report.mjs'
import { summarizeGrid } from '../improvement/grid-report.mjs'
import { channels, changes, media, rms } from './decision.mjs'
import { affected, geometry, summary } from './prior.mjs'
import { tally } from './screen.mjs'

const round = (v) => (Number.isFinite(v) ? Number(v.toPrecision(8)) : null)
const usable = (a, b) => Number.isFinite(a) && Number.isFinite(b)
export function stats(values) {
  const ordered = values.filter(Number.isFinite).toSorted((a, b) => a - b)
  if (!ordered.length) return { n: 0, median: null }
  const rank = (p) => round(ordered[Math.ceil(p * ordered.length) - 1])
  return {
    n: ordered.length,
    mean: round(ordered.reduce((a, b) => a + b, 0) / ordered.length),
    p10: rank(0.1),
    median: rank(0.5),
    p90: rank(0.9),
  }
}

function paired(rows, values, tolerance = 0) {
  const series = rows.map(values).filter(([a, b]) => usable(a, b))
  const diff = series.map(([a, b]) => b - a)
  const down = diff.filter((d) => d < -tolerance).length
  const up = diff.filter((d) => d > tolerance).length
  return {
    before: stats(series.map(([a]) => a)),
    after: stats(series.map(([, b]) => b)),
    delta: stats(diff),
    up,
    down,
    tied: diff.length - up - down,
  }
}

// Counts by reason can overlap. "alone" asks how often the stored observer
// named exactly one blocker, not how many would pass after a hypothetical edit.
export function unmet(grades) {
  const failed = grades.filter((r) => r.status === 'fail')
  const reasons = failed.map((r) => [...new Set(r.reasons)])
  assert.ok(reasons.every((v) => v.length))
  return {
    failed: failed.length,
    any: tally(reasons.flat()),
    alone: tally(reasons.filter((v) => v.length === 1).flat()),
    multiple: reasons.filter((v) => v.length > 1).length,
    aboveTotal: reasons.filter((v) => !v.includes('emss.below90')).length,
    missing: grades.filter((r) => r.status === 'incomplete').length,
  }
}

export function gates(rows, pick) {
  const list = rows.map(pick)
  const adjusted = list.map(([a, b]) => changes(a, b))
  const lost = adjusted.flatMap((r, j) => r.lost.map((k) => [rows[j].id, k]))
  return {
    n: rows.length,
    old: tally(list.map(([a]) => a.status)),
    current: tally(list.map(([, b]) => b.status)),
    unmet: [0, 1].map((i) => unmet(list.map((pair) => pair[i]))),
    gained: tally(adjusted.flatMap((r) => r.gained)),
    lost,
    emss: paired(list, ([a, b]) => [a.emss, b.emss]),
    components: Object.fromEntries(
      channels.map((key, c) => [key, paired(list, ([a, b]) => [a.scores[c], b.scores[c]])]),
    ),
  }
}

function channelReport(rows, key) {
  const all = rows.map((r) => r.channel[key]).filter(Boolean)
  const absolute = (x) => (Number.isFinite(x) ? Math.abs(x) : null)
  const fine = (a) => a.filter(Number.isFinite)
  const pp = (a) => ({
    n: a.length,
    low: a.filter((v) => v < -0.1).length,
    high: a.filter((v) => v > 0.1).length,
    within: a.filter((v) => Math.abs(v) <= 0.1).length,
  })
  const absoluteRms = ({ rms: [source, before, after] }) => [
    Math.abs(before - source),
    Math.abs(after - source),
  ]
  return {
    n: all.length,
    distributionTV: paired(all, (a) => [a.before.tv, a.after.tv], 1e-7),
    sourceRms: stats(all.map((c) => c.rms[0])),
    rms: paired(all, (a) => a.rms.slice(1)),
    absoluteRmsError: paired(all, absoluteRms, 1e-7),
    fineShareError: paired(
      all,
      (a) => [absolute(a.before.fineDelta), absolute(a.after.fineDelta)],
      1e-7,
    ),
    fine: ['before', 'after'].map((k) => pp(fine(all.map((a) => a[k].fineDelta)))),
  }
}
function classify(roles) {
  const keys = ['joint', 'patch'].filter((role) => roles.includes(role))
  return keys.join('+') || 'control'
}
function direction(c) {
  if (!Number.isFinite(c)) return 'unavailable'
  return c < -0.1 ? 'low' : c > 0.1 ? 'high' : 'within'
}

export function review(high, low, bands, manifest, picks) {
  return high.map((record, i) => {
    const { id, family, samples } = record
    const spectra = bands[i]
    const roles = manifest.get(id).roles
    const choice = picks.get(id)
    assert.equal(affected(roles), !!choice)
    const channel = inspectBands(spectra, record)
    for (const k of media) {
      if (channel[k]) channel[k].rms = [spectra.source, ...spectra.samples].map((s) => rms(s[k]))
    }
    const before = summary.get(id).measurement
    const after = low.get(id).measurement
    const reference = geometry.get(id).profile
    const p90 = reference.negativeZ ? null : reference.angles[2]
    const native = samples.slice(0, 2)
    const webgl = samples.slice(2)
    const cpu = [before, after]
    const relation = (side) => media.map((k) => direction(channel[k]?.[side].fineDelta)).join('/')
    const registered = choice?.params.registration
    return {
      id,
      family,
      group: classify(roles),
      roles,
      choice,
      channel,
      relation: relation('before'),
      now: relation('after'),
      p90,
      geometry: registered?.courses ? 'courses' : registered ? 'oriented' : 'preserved',
      native,
      webgl,
      cpu,
      changed: native[0].raw !== native[1].raw,
      width: record.width,
      height: record.height,
      source: record.source,
      metric: record.metric,
      conditions: { webgpu: changes(...native), webgl2: changes(...webgl), cpu: changes(...cpu) },
    }
  })
}

// Report simultaneous passes on the same ID. Totals per API and per scale
// alone can hide a gain on one specimen at the expense of another.
export function intersection(list) {
  const rows = list.map((r) => {
    const change = (a, b) => (usable(a, b) ? round(b - a) : null)
    const pass = [0, 1].map((i) => [r.native, r.webgl, r.cpu].every((v) => v[i].status === 'pass'))
    return {
      id: r.id,
      pass,
      coarse: change(r.cpu[0].emss, r.cpu[1].emss),
      native: change(r.native[0].emss, r.native[1].emss),
    }
  })
  const declines = rows
    .filter((r) => r.coarse !== null && r.coarse < 0)
    .sort((a, b) => a.coarse - b.coarse)
  const paired = rows.filter((r) => usable(r.native, r.coarse))
  return {
    n: rows.length,
    paired: paired.length,
    before: rows.filter((r) => r.pass[0]).length,
    after: rows.filter((r) => r.pass[1]).length,
    gained: rows.filter((r) => !r.pass[0] && r.pass[1]).length,
    lost: rows.filter((r) => r.pass[0] && !r.pass[1]).map((r) => r.id),
    improvedBoth: paired.filter((r) => r.native > 0 && r.coarse > 0).length,
    lower128: declines.length,
    worst128: declines.slice(0, 10),
  }
}
export function breakdown(list) {
  const simple = (r) => gates(r, (v) => v.native)
  const angle = (r) => r.native.map((x) => (usable(x.p90, r.p90) ? Math.abs(x.p90 - r.p90) : null))
  return {
    n: list.length,
    changed: list.filter((r) => r.changed).length,
    choices: tally(list.map((r) => (r.choice ? r.choice.stage + '/' + r.choice.recipe : 'control'))),
    registrations: tally(list.map((r) => r.geometry)),
    fineStates: [tally(list.map((r) => r.relation)), tally(list.map((r) => r.now))],
    simultaneous: intersection(list),
    webgpu: simple(list),
    webgl2: gates(list, (v) => v.webgl),
    coarse: gates(list, (v) => v.cpu),
    p90AbsErrorDeg: paired(list, angle),
    ...Object.fromEntries(media.map((k) => [k, channelReport(list, k)])),
  }
}
export function measure(high, low, annotations) {
  const group = (fn, aggregate) =>
    Object.fromEntries([...Map.groupBy(annotations, fn)].map(([k, list]) => [k, aggregate(list)]))
  const short = (list) => {
    const { n, changed, webgpu, coarse, luma, normal } = breakdown(list)
    return {
      n,
      changed,
      simultaneous: intersection(list),
      old: webgpu.old,
      current: webgpu.current,
      frequency: webgpu.components.frequency,
      fineAfter: tally(list.map((r) => r.now)),
      unmet: webgpu.unmet[1],
      native: webgpu.emss,
      cpu: coarse.emss,
      luma: luma.distributionTV,
      normal: normal.distributionTV,
    }
  }
  return {
    grid: summarizeGrid(high, low, []),
    all: breakdown(annotations),
    affected: breakdown(annotations.filter((r) => r.choice)),
    group: group((r) => r.group, short),
    containing: Object.fromEntries(
      ['joint', 'patch'].map((role) => [role, short(annotations.filter((r) => r.roles.includes(role)))]),
    ),
    geometry: group((r) => r.geometry, short),
    fineLevels: group((r) => r.relation, short),
  }
}

function card(row) {
  const { id, choice, cpu, native, webgl, channel, source, p90 } = row
  const [old, next] = native
  const spec = choice?.params
  const out = {
    id,
    family: row.family,
    group: row.group,
    layout: row.roles[0],
    ornament: row.roles[1],
    width: row.width,
    height: row.height,
    strategy: choice?.stage,
    variation: choice?.recipe,
    distribution: row.geometry,
    fineBefore: row.relation,
    fineAfter: row.now,
    changed: row.changed,
    before1k: old.emss,
    after1k: next.emss,
    statusBefore: old.status,
    statusAfter: next.status,
    frequencyBefore: old.scores[1],
    frequencyAfter: next.scores[1],
    gl2Before: webgl[0].emss,
    gl2After: webgl[1].emss,
    gl2StatusBefore: webgl[0].status,
    gl2Status: webgl[1].status,
    before128: cpu[0].emss,
    after128: cpu[1].emss,
    statusBefore128: cpu[0].status,
    statusAfter128: cpu[1].status,
    sphereBefore: cpu[0].sphere,
    sphereAfter: cpu[1].sphere,
    referenceP90: p90,
    beforeP90: old.p90,
    afterP90: next.p90,
    negativeZ: source.negativeZ,
    missingMask: source.missingMask,
    gained: row.conditions.webgpu.gained.join(','),
    lost: row.conditions.webgpu.lost.join(','),
    reasons: next.reasons.join(','),
    reasons128: cpu[1].reasons.join(','),
    lumaDetail: spec?.lumaDetail,
    lumaSizeM: spec?.lumaSizeM,
    normalDepthM: spec?.normalDepthM,
    normalSizeM: spec?.normalSizeM,
    seedPasses128: row.seedPasses,
    colorCandidatesRemoved: row.vetoes,
    sourceAxis: row.pattern?.courses?.[0]?.axis,
    sourceCycles: row.pattern?.courses?.[0]?.cycles,
    axisBefore: row.pattern?.courses?.[1]?.axis,
    cyclesBefore: row.pattern?.courses?.[1]?.cycles,
    axisAfter: row.pattern?.courses?.[2]?.axis,
    cyclesAfter: row.pattern?.courses?.[2]?.cycles,
    periodMatched: row.pattern?.counts?.[1],
    sourceIntervalM: row.pattern?.courses?.[0]?.pitchM,
    beforeIntervalM: row.pattern?.courses?.[1]?.pitchM,
    afterIntervalM: row.pattern?.courses?.[2]?.pitchM,
    directionErrorDegBefore: round(row.pattern?.degrees?.[0]),
    directionErrorDegAfter: round(row.pattern?.degrees?.[1]),
  }
  for (const [i, key] of channels.entries())
    if (key !== 'frequency') {
      out[key + 'Before'] = old.scores[i]
      out[key + 'After'] = next.scores[i]
    }
  for (const key of media) {
    const c = channel[key]
    out[key + 'TVBefore'] = round(c?.before.tv)
    out[key + 'TVAfter'] = round(c?.after.tv)
    out[key + 'RmsSource'] = round(c?.rms[0])
    out[key + 'RmsBefore'] = round(c?.rms[1])
    out[key + 'RmsAfter'] = round(c?.rms[2])
    out[key + 'FineSource'] = round(c?.after.fineSource)
    out[key + 'FineBefore'] = round(c?.before.fineGenerated)
    out[key + 'FineAfter'] = round(c?.after.fineGenerated)
  }
  return out
}
export function scorecard(rows) {
  const cards = rows.map(card)
  const header = Object.keys(cards[0])
  const text = [header, ...cards.map((r) => header.map((k) => r[k] ?? '-'))]
  return text.map((cells) => cells.join('\t') + '\n').join('')
}
