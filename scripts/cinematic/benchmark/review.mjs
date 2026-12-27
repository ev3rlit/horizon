/** Offline, deterministic replay of a complete baseline. Keep incomplete metrics
 * visible as diagnostics and keep them out of the acceptance table. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { difference, region } from './colors.mjs'
import { pathToFileURL } from 'node:url'
import { budget, percentile, summarize, decide, requests } from '../verify-measure.ts'
import { order, readArchive, save } from './archive.mjs'
import { decode, sha } from './decode.mjs'

const total = (values) => values.reduce((a, b) => a + b, 0)
function tally(records) {
  const counts = {}
  for (const record of records)
    for (const [k, n] of Object.entries(record)) counts[k] = (counts[k] ?? 0) + n
  return counts
}
function frequencies(keys) {
  return tally(keys.map((k) => ({ [k]: 1 })))
}
function range(xs) {
  const a = xs.filter(Number.isFinite)
  if (!a.length) return { n: 0 }
  return { n: a.length, min: Math.min(...a), median: percentile(a, 0.5), max: Math.max(...a) }
}
function qualified(d) {
  return (
    !d.failed &&
    !d.issues.some((s) => ['profile', 'browser', 'lost trace'].includes(s)) &&
    !d.readerIssues.includes('clock')
  )
}
function complete(d, metric) {
  if (!qualified(d) || !Number.isFinite(d.measured[metric])) return false
  switch (metric) {
    case 'peakMiB':
      return d.completeBytes
    case 'cpuMs':
      return !d.cpuInconsistent && d.cpuPairedMs.n === budget.frames
    case 'gpuMs':
      return d.density.every((n) => n >= Math.ceil((budget.frames / 2) * budget.valid.eachHalf))
    case 'presentMs':
      return (
        d.gapsMs.n === budget.frames - 1 &&
        !d.disordered &&
        !d.duplicates &&
        !d.missing.length &&
        !d.readerIssues.includes('not realtime') &&
        !d.issues.includes('not realtime')
      )
    case 'responseMs':
    case 'exactMs':
      return d.arrivalMs.n === requests('seek').length && !d.missing.length
    case 'wallMs':
      return (
        !d.issues.length &&
        d.images === 48 &&
        d.audio === 48 &&
        d.auxiliary === 48 &&
        d.masterWav &&
        d.attempts === 192
      )
    case 'readMiB':
      return !d.issues.includes('source reads')
    case 'uploadMiB':
      return !d.issues.includes('transfers')
    case 'firstInputMs':
      return !d.issues.includes('input') && !d.issues.includes('missing input')
    case 'coldMs':
      return !d.issues.includes('cold') && !d.issues.includes('warmup')
    default:
      throw Error('Unknown budget key ' + metric)
  }
}
function fold(rows, metric, limit) {
  const valid = rows.filter((d) => complete(d, metric))
  const a = range(valid.map((d) => d.measured[metric]))
  const value = valid.length !== budget.repeats ? undefined : metric.endsWith('MiB') ? a.max : a.median
  return {
    ...a,
    raw: range(rows.map((d) => d.measured?.[metric])),
    excluded: rows.filter((d) => !valid.includes(d)).map((d) => d.rep),
    limit,
    value,
    status: value === undefined ? 'incomplete' : value > limit ? 'over' : 'within',
  }
}
function group(all) {
  const path = all[0].path
  const rows = all.filter((d) => !d.failed)
  const file = path === 'capture',
    seek = path === 'seek'
  const sum = (key) => total(rows.map((d) => d[key]))
  const aggregate = (key) => range(rows.map((d) => d[key]))
  const p95 = (key) => range(rows.map((d) => d[key]?.p95))
  const bytes = {
    logicalPeakMiB: range(rows.map((d) => d.measured.peakMiB)),
    readbackMiB: range(rows.map((d) => d.measured.readbackMiB)),
    writeMiB: range(rows.map((d) => d.measured.writeMiB)),
    heapUsedMiB: range(rows.map((d) => d.memory?.heapUsedMiB)),
    heapReservedMiB: range(rows.map((d) => d.memory?.heapReservedMiB)),
  }
  const limits = Object.fromEntries(
    Object.entries(budget.limits[path]).map(([metric, limit]) => [metric, fold(all, metric, limit)]),
  )
  const available = rows.filter(qualified)
  const base = {
    plannedRequests: requests(path).length * all.length,
    failed: all.filter((r) => r.failed).map((r) => r.rep),
    recorded: rows.map((r) => r.rep),
    eligible: available.map((r) => r.rep),
    limits,
    bytes,
    requests: sum('observations'),
    issueCounts: frequencies(all.flatMap((d) => d.issues)),
  }
  if (!rows.length)
    return {
      limits,
      plannedRequests: base.plannedRequests,
      eligible: [],
      recorded: [],
      failed: base.failed,
      issueCounts: base.issueCounts,
    }
  if (file) {
    const segments = [
      'startupMs',
      'producerMs',
      'sendingMs',
      'bridgeMs',
      'publicationMs',
      'verifyMs',
      'checksMs',
    ]
    return {
      ...base,
      images: sum('images'),
      audio: sum('audio'),
      auxiliary: sum('auxiliary'),
      samplesPerChannel: sum('stereo'),
      exposures: sum('attempts'),
      masterWav: rows.filter((d) => d.masterWav).length,
      auxVersions: new Set(rows.map((d) => d.auxDigest)).size,
      stages: Object.fromEntries(segments.map((k) => [k, aggregate(k)])),
      eligibleStages: Object.fromEntries(segments.map((k) => [k, range(available.map((d) => d[k]))])),
      eligibleBridgeAndPostMs: range(available.map((d) => d.sendingMs + d.bridgeMs)),
      nodePeakRssMiB: aggregate('nodePeakRssMiB'),
      nodePeakBuffersMiB: aggregate('nodePeakBuffersMiB'),
      nodePeakUsedMiB: aggregate('nodePeakUsedMiB'),
      sentMiB: aggregate('receivedMiB'),
      bridgeAndPostMs: range(rows.map((d) => d.sendingMs + d.bridgeMs)),
      bridgeAndPostFraction: range(rows.map((d) => (d.sendingMs + d.bridgeMs) / d.measured.wallMs)),
    }
  }
  const common = {
    ...base,
    optics: Object.fromEntries(
      [
        'peakPositionMm',
        'peakRotationDeg',
        'peakAimDeg',
        'peakFovDeg',
        'peakCenterPx',
        'peakCenterAt1080Px',
      ].map((k) => [k, range(rows.map((d) => d.geometry?.[k]))]),
    ),
    linked: sum('linked'),
    exact: sum('displayed'),
    calibrated: sum('calibrations'),
    missing: frequencies(rows.flatMap((d) => d.missing.map(([, reason]) => reason))),
    duplicate: sum('duplicates'),
    outOfOrder: sum('disordered'),
    fallback: sum('qualitySubstitutions'),
    feedbackMs: p95('feedbackMs'),
    requestToConfirmedMs: p95('arrivalMs'),
    trajectoryCount: new Set(rows.map((d) => d.mainDigest)).size,
  }
  if (seek)
    return {
      ...common,
      eligibleFeedbackMs: range(available.map((d) => d.feedbackMs?.p95)),
      eligibleFeedback: total(available.map((d) => d.feedbackMs?.n)),
      eligibleConfirmed: total(available.map((d) => d.displayed)),
      repeatMismatches: total(rows.map((d) => d.repeats.filter((pair) => !pair.matches).length)),
      pixelVersions: new Set(rows.map((d) => d.pixelDigest)).size,
    }
  const raw = rows.flatMap((d) => Object.values(d.invalid))
  return {
    ...common,
    displayViews: total(rows.map((d) => d.displayed * d.views)),
    gpuValid: total(rows.map((d) => d.gpuMs.n)),
    gpuInvalid: frequencies(raw),
    halves: rows.map((d) => d.density),
    threadMs: p95('cpuThreadMs'),
    wallToSubmitMs: p95('cpuWallMs'),
    clockInconsistent: sum('cpuInconsistent'),
    traceOverrun: total(rows.map((d) => d.traceClock.overrunUs.n)),
    traceOverOneUs: total(rows.map((d) => d.traceClock.overOneUs)),
    tracePeakExcessUs: range(rows.map((d) => d.traceClock.overrunUs.max)).max,
    eligibleTraceOverOneUs: total(available.map((d) => d.traceClock.overOneUs)),
    cpuMaxOverrunMs: aggregate('cpuLargestExcessMs'),
    adjacentMs: p95('adjacentMs'),
    completionMs: p95('completionMs'),
    nonmatching: rows.filter((d) => !qualified(d)).map((d) => d.rep),
    eligibleIntervals: total(available.map((d) => d.gapsMs.n)),
    eligibleSlow: total(available.map((d) => d.overBudget)),
    eligiblePeriods: tally(available.map((d) => d.slow.periods)),
    eligibleTransitions: tally(available.map((d) => d.transitionBuckets)),
    eligibleExcessGpuMs: range(available.map((d) => d.slow.gpu.p95)),
    eligibleAfterSubmitMs: range(available.map((d) => d.slow.afterSubmit.p95)),
    eligibleClocks: total(available.map((d) => d.cpuInconsistent)),
    eligibleWallMs: range(available.map((d) => d.cpuWallMs.p95)),
    eligibleGpu: total(available.map((d) => d.gpuMs.n)),
    slow: sum('overBudget'),
    slowPeriods: tally(rows.map((d) => d.slow.periods)),
    slowGpuMs: range(rows.map((d) => d.slow.gpu.p95)),
    slowWallMs: range(rows.map((d) => d.slow.wall.p95)),
    maxGapMs: range(rows.map((d) => d.gapsMs.max)).max,
  }
}
export function aggregate(runs) {
  assert.deepEqual(
    runs.map(({ run, rep, api, path }) => ({ run, rep, api, path })),
    order,
  )
  const groups = {},
    over = [],
    incomplete = []
  for (const api of budget.apis) {
    for (const path of budget.paths) {
      const id = api + '.' + path
      const selected = runs.filter((d) => d.api === api && d.path === path)
      const result = group(selected)
      groups[id] = result
      for (const [metric, reading] of Object.entries(result.limits)) {
        if (reading.status === 'over') over.push(id + '.' + metric)
        if (reading.status === 'incomplete') incomplete.push(id + '.' + metric)
      }
    }
  }
  return {
    over,
    incomplete,
    groups,
    failedRuns: runs.filter((d) => d.failed).map((d) => d.run),
    playAndPairTrajectories: new Set(
      runs.filter((d) => !d.failed && ['play', 'pair'].includes(d.path)).map((d) => d.mainDigest),
    ).size,
  }
}
/** Decode only the saved calibration frames. Never compare a resized image
 * against a fixed-DPR reading or select a replacement for a missing repetition. */
export function compareScreens(dir, details, manifest) {
  const samples = new Map()
  const comparisons = {}
  for (const [i, { run, pictures }] of manifest.runs.entries()) {
    const d = details[i]
    assert.equal(run, d.run)
    if (!qualified(d)) continue
    for (const [key, png] of Object.entries(pictures)) {
      const seq = Number(key)
      if (
        (seq === -1 && d.issues.includes('cold')) ||
        (seq === budget.frames && d.issues.includes('input')) ||
        (d.path === 'seek' && d.missing.some(([index]) => index === seq))
      )
        continue
      const frame = seq === -1 ? 0 : seq === budget.frames ? seq : requests('seek')[seq]
      const label = (seq === -1 ? 'cold' : seq === budget.frames ? 'input' : 'seek') + '-' + frame
      const bytes = readFileSync(join(dir, png + '.png'))
      assert.equal(sha(bytes), png)
      const image = PNG.sync.read(bytes)
      for (const view of d.path === 'pair' ? ['main', 'guest'] : ['main']) {
        const width = view === 'main' ? budget.size[0] : budget.guestSize[0]
        const height = view === 'main' ? budget.size[1] : budget.guestSize[1]
        const rgb = region(image, view === 'main' ? 0 : budget.size[0], width, height)
        const name = label + '-' + view
        if (!samples.has(name)) samples.set(name, new Map())
        const group = samples.get(name)
        if (!group.has(d.api)) group.set(d.api, new Map())
        const versions = group.get(d.api),
          hash = sha(rgb)
        if (!versions.has(hash)) versions.set(hash, { rgb, runs: [] })
        versions.get(hash).runs.push(run)
      }
    }
  }
  for (const [name, group] of samples) {
    const versions = Object.fromEntries(
      [...group].map(([api, byHash]) => [
        api,
        Array.from(byHash, ([digest, info]) => ({ digest, runs: info.runs })),
      ]),
    )
    const diffs = []
    for (const [a, left] of group.get('webgpu') ?? [])
      for (const [b, right] of group.get('webgl2') ?? []) {
        const width = (name.endsWith('guest') ? budget.guestSize : budget.size)[0]
        const { histogram, ...diff } = difference(left.rgb, right.rgb, width)
        diffs.push({ a, b, ...diff })
      }
    comparisons[name] = { versions, diffs }
  }
  return comparisons
}
function review(dir, out, seconds) {
  const baselineSeconds = Number(seconds)
  assert(
    Number.isSafeInteger(baselineSeconds) && baselineSeconds > 0,
    'Pass the cumulative time in seconds',
  )
  const files = [],
    details = [],
    reports = []
  mkdirSync(out)
  const failures = []
  for (const record of readArchive(dir)) {
    // Leave an explicit hole. Never manufacture timing or zero-byte events
    // for an aborted run, even to satisfy the 03 reader's fixed-length input.
    if ('error' in record) {
      const {
        meta: { run, api, path, rep },
        stamp,
        error,
      } = record
      failures.push({ index: details.length, run, stamp })
      details.push({ run, api, path, rep, failed: true, stamp, error, issues: ['aborted'] })
      console.log(run, 'aborted', stamp)
      continue
    }
    const { report, detail, jsonl } = decode(record)
    const file = detail.run + '.jsonl'
    const stream = jsonl()
    writeFileSync(join(out, file), stream, { flag: 'wx' })
    files.push(file)
    details.push({
      ...detail,
      readerIssues: [...new Set(report.errors.filter((e) => !/^cpu [0-9]+$/.test(e)))],
      jsonl: sha(stream),
    })
    reports.push(report)
    console.log(detail.run, detail.observations, detail.issues.join(','))
  }
  const baseline = summarize(reports)
  const decision = decide(baseline, baselineSeconds)
  const archive = readFileSync(join(dir, 'manifest.json'))
  const manifest = sha(archive)
  save(join(out, 'calibration.json'), compareScreens(dir, details, JSON.parse(archive)))
  save(join(out, 'series.json'), { baseline: { files, failures, seconds: baselineSeconds }, trials: [] })
  save(join(out, 'runs.json'), details)
  save(join(out, 'summary.json'), {
    manifest,
    build: baseline.build,
    source: baseline.source,
    ...decision,
    ...aggregate(details),
  })
  if (decision.decision === 'incomplete') process.exitCode = 1
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  review(...process.argv.slice(2))
