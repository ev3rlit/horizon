/** Independently reconstitute device and host time, allocation lifetimes and acceptance from raw JSONL.
 * @module
 */
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import type { Row, Path } from './measure.js'

type Budget = {
  device: Record<string, unknown>
  scene: [string, number]
  take: [string, number]
  size: number[]
  guestSize: number[]
  apis: string[]
  seed: number
  paths: Path[]
  repeats: number
  frames: number
  fps: number
  warmup: number[]
  seeks: { prefix: number[]; append: { count: number; multiply: number; add: number; mod: number } }
  capture: { range: [number, number]; samples: number }
  valid: { eachHalf: number; wallToleranceMs: number; resolveMs: number }
  limits: Record<Path, Record<string, number>>
  decision: {
    quantile: number
    seekRatio: number
    otherRatio: number
    guardRatio: number
    maxSeconds: number
    maxAttempts: number
  }
}
export const budget: Budget = JSON.parse(
  readFileSync(
    new URL('../../docs/features/cinematic-engine/fixtures/02/budget.json', import.meta.url),
    'utf8',
  ),
)
const integer = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0
const nonblank = (n: unknown): n is string => typeof n === 'string' && !!n.trim()
const proof = (r?: Row) => nonblank(r?.proof)
const range = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from)
/** Derive expected display or output frames in request order from the frozen workload. */
export function requests(path: Path, b: Budget = budget) {
  if (path === 'capture') return range(b.capture.range[1] - b.capture.range[0], b.capture.range[0])
  if (path !== 'seek') return range(b.frames)
  const a = b.seeks.append
  return b.seeks.prefix.concat(range(a.count).map((i) => (a.multiply * i + a.add) % a.mod))
}
/** Nearest rank on the complete set, with no trimming or fabricated samples. */
export function percentile(samples: readonly number[], q: number) {
  if (!samples.length || !(q > 0 && q <= 1) || !samples.every(Number.isFinite))
    throw new RangeError('samples')
  return [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * q) - 1]
}
/** Sum a union of intervals in a single time domain, preserving work overlapping across passes or threads. */
export function occupied(intervals: Row['intervals']): number | undefined {
  if (
    !Array.isArray(intervals) ||
    !intervals.length ||
    intervals.some(
      (x) => !Array.isArray(x) || x.length !== 2 || !x.every(Number.isFinite) || x[1] < x[0],
    )
  )
    return
  let end = -Infinity,
    total = 0
  for (const [a, b] of [...intervals].sort(([a], [b]) => a - b)) {
    total += Math.max(0, b - Math.max(a, end))
    end = Math.max(end, b)
  }
  return Number.isFinite(total) ? total : undefined
}
export type RunReport = {
  run: string
  api: string
  path: Path
  rep: number
  build: string
  source: string
  expected: number
  elapsedMs?: number
  errors: string[]
  invalid: Record<number, string>
  metrics: Record<string, number>
}
function timer(api: string, group: Row[], submit: Row, generation: number, b: Budget): string | number {
  const timers = group.filter((r) => r.phase === 'gpu'),
    done = group.filter((r) => r.phase === 'complete')
  if (timers.length !== 1 || done.length !== 1)
    return timers.length > 1 || done.length > 1 ? 'duplicate' : 'missing'
  const t = timers[0],
    complete = done[0]
  if (t.deviceGeneration !== generation || complete.deviceGeneration !== generation) return 'generation'
  if (
    t.submission !== submit.submission ||
    complete.submission !== submit.submission ||
    t.frame !== submit.frame ||
    complete.frame !== submit.frame
  )
    return 'identity'
  if (t.disjoint !== false) return 'disjoint'
  if (
    complete.stamp < submit.stamp ||
    t.stamp < complete.stamp ||
    t.stamp - complete.stamp > b.valid.resolveMs
  )
    return 'resolution'
  const ms = occupied(t.intervals)
  if (ms === undefined || (api === 'webgl2' && t.intervals?.length !== 1)) return 'invalid'
  if (ms > complete.stamp - submit.stamp + b.valid.wallToleranceMs) return 'wall'
  return ms
}

const special = new Set([
  'start',
  'cold',
  'warm',
  'end',
  'input',
  'inputDisplay',
  'read',
  'upload',
  'readback',
  'write',
  'alloc',
  'free',
  'note',
])

/** Validate a single execution, including its expected request lattice and first/last half timer density. */
export function verifyRun(rows: readonly Row[], b: Budget = budget): RunReport {
  if (!rows.length) throw new RangeError('empty run')
  const { run, api, path, rep, build, source, deviceGeneration } = rows[0]
  const errors: string[] = [],
    invalid: Record<number, string> = {},
    metrics: Record<string, number> = {}
  const frames = requests(path, b)
  const report = {
    run,
    api,
    path,
    rep,
    build,
    source,
    expected: frames.length,
    errors,
    invalid,
    metrics,
    elapsedMs: 0,
  }
  function reject(s: string) {
    if (errors.length < 100) errors.push(s)
  }
  if (
    !b.paths.includes(path) ||
    !b.apis.includes(api) ||
    ![run, build, source].every(nonblank) ||
    !integer(deviceGeneration) ||
    !integer(rep) ||
    !rep ||
    rep > b.repeats
  ) {
    reject('header')
    return report
  }
  const groups = new Map<number, Row[]>(),
    global = new Map<string, Row[]>()
  const allocations = new Map<string, number>()
  let used = 0,
    peak = 0,
    read = 0,
    upload = 0,
    readback = 0,
    write = 0
  const chronological = [...rows].sort((a, b) => a.stamp - b.stamp)
  for (const row of chronological) {
    const gpu = row.phase === 'gpu' || row.phase === 'complete'
    if (
      row.run !== run ||
      row.api !== api ||
      row.path !== path ||
      row.rep !== rep ||
      row.build !== build ||
      row.source !== source ||
      row.seed !== b.seed ||
      (!gpu && row.deviceGeneration !== deviceGeneration) ||
      !Number.isFinite(row.stamp) ||
      !integer(row.seq) ||
      !integer(row.frame) ||
      !nonblank(row.view)
    )
      reject('identity')
    if (special.has(row.phase)) {
      if (!global.has(row.phase)) global.set(row.phase, [])
      global.get(row.phase)!.push(row)
    } else {
      if (
        !['request', 'cpu', 'submit', 'complete', 'gpu', 'display', 'verify'].includes(row.phase) ||
        row.seq >= frames.length ||
        (!gpu && row.frame !== frames[row.seq])
      )
        reject('lattice ' + row.seq)
      if (!groups.has(row.seq)) groups.set(row.seq, [])
      groups.get(row.seq)!.push(row)
    }
    if (['alloc', 'read', 'upload', 'readback', 'write'].includes(row.phase)) {
      if (!integer(row.bytes)) {
        reject('bytes')
        continue
      }
      if (row.phase === 'read') read += row.bytes
      if (row.phase === 'upload') upload += row.bytes
      if (row.phase === 'write') write += row.bytes
      if (row.phase === 'readback') readback += row.bytes
      if (row.phase === 'alloc') {
        if (!nonblank(row.id) || !row.bytes || allocations.has(row.id)) {
          reject('allocation')
          continue
        }
        allocations.set(row.id, row.bytes)
        used += row.bytes
        peak = Math.max(peak, used)
      }
    }
    if (row.phase === 'free') {
      if (!nonblank(row.id) || !allocations.has(row.id)) {
        reject('free')
        continue
      }
      used -= allocations.get(row.id)!
      allocations.delete(row.id)
    }
  }
  if (
    !global.has('alloc') ||
    !global.has('read') ||
    !global.has('upload') ||
    ![peak, read, upload, write, readback].every(integer) ||
    (path === 'capture' && (!write || !readback))
  )
    reject('byte coverage')
  if (global.has('write')) metrics.writeMiB = write / 2 ** 20
  if (global.has('readback')) metrics.readbackMiB = readback / 2 ** 20
  Object.assign(metrics, {
    peakMiB: peak / 2 ** 20,
    readMiB: read / 2 ** 20,
    uploadMiB: upload / 2 ** 20,
  })
  function one(phase: string): Row | undefined {
    const entries = global.get(phase) ?? []
    if (entries.length !== 1) reject(phase)
    return entries[0]
  }
  const start = one('start'),
    end = one('end')
  if (!start || !end) return report
  report.elapsedMs = end.stamp - start.stamp
  if (
    start.stamp !== chronological[0].stamp ||
    end.stamp !== chronological.at(-1)?.stamp ||
    end.stamp <= start.stamp
  )
    reject('clock')
  if (
    start.hardware !== true ||
    start.fresh !== true ||
    start.foreground !== true ||
    start.scale !== 1 ||
    start.fps !== b.fps ||
    !isDeepStrictEqual(start.scene, b.scene) ||
    !isDeepStrictEqual(start.take, b.take) ||
    !isDeepStrictEqual(start.device, b.device) ||
    !isDeepStrictEqual(start.size, b.size) ||
    (path === 'pair' && !isDeepStrictEqual(start.guestSize, b.guestSize))
  )
    reject('profile')
  if (end.completeBytes !== true || end.quality !== true || !proof(end))
    reject('quality or byte evidence')
  let previous = start.stamp
  if (path === 'capture') metrics.wallMs = end.stamp - start.stamp
  else {
    const cold = one('cold'),
      warm = one('warm')
    if (
      !cold ||
      !warm ||
      !proof(cold) ||
      warm.frames !== b.warmup[1] - b.warmup[0] ||
      warm.stamp < cold.stamp
    )
      reject('warmup')
    else {
      metrics.coldMs = cold.stamp - start.stamp
      previous = warm.stamp
    }
  }
  const realtime = path === 'play' || path === 'pair'
  const device: number[] = [],
    cpu: number[] = [],
    response: number[] = [],
    exact: number[] = []
  const views = path === 'pair' ? ['main', 'guest'] : ['main']
  const presents = views.map(() => [] as number[])
  const seen = new Set<number>(),
    proofs = new Set<string>()
  for (const [seq] of frames.entries()) {
    const group = groups.get(seq) ?? []
    const of = (p: string) => group.filter((r) => r.phase === p)
    if (path === 'capture') {
      const [v] = of('verify')
      if (
        of('verify').length !== 1 ||
        !proof(v) ||
        v?.samples !== b.capture.samples ||
        proofs.has(v.proof!)
      )
        reject('output ' + seq)
      else proofs.add(v.proof!)
      continue
    }
    const [req] = of('request'),
      [submit] = of('submit')
    if (
      of('request').length !== 1 ||
      of('submit').length !== 1 ||
      !integer(submit?.submission) ||
      seen.has(submit.submission) ||
      !req ||
      req.stamp < previous ||
      submit.stamp < req.stamp
    ) {
      reject('request ' + seq)
      continue
    }
    seen.add(submit.submission)
    previous = req.stamp
    const shown = of('display')
    for (const r of shown) {
      if (
        !views.includes(r.view) ||
        !proof(r) ||
        r.stamp < req.stamp ||
        proofs.has(r.proof!) ||
        typeof r.exact !== 'boolean' ||
        !integer(r.submission)
      )
        reject('display identity ' + seq)
      else proofs.add(r.proof!)
    }
    for (const [index, view] of views.entries()) {
      const matching = shown.filter((r) => r.view === view && r.exact === true)
      const first = matching[0]
      if (
        matching.length !== 1 ||
        first.submission !== submit.submission ||
        first.stamp < submit.stamp
      ) {
        reject('display ' + view + ' ' + seq)
        continue
      }
      const stamps = presents[index]
      if (realtime && stamps.length && first.stamp <= stamps.at(-1)!) reject('display order ' + seq)
      stamps.push(first.stamp)
      if (path === 'seek') {
        if (shown.at(-1) !== first) reject('late proxy ' + seq)
        response.push(shown[0].stamp - req.stamp)
        exact.push(first.stamp - req.stamp)
        previous = first.stamp
      }
    }
    if (!realtime) continue
    if (shown.length !== views.length) reject('duplicate presentation ' + seq)
    const work = of('cpu')
    const time = occupied(work[0]?.intervals)
    if (
      work.length !== 1 ||
      time === undefined ||
      work[0].intervals!.some(([a, z]) => a < req.stamp || z > submit.stamp)
    )
      reject('cpu ' + seq)
    else cpu.push(time)
    const sample = timer(api, group, submit, deviceGeneration, b)
    if (typeof sample === 'number') device.push(sample)
    else invalid[seq] = sample
  }
  const stat = (key: string, v: number[]) => {
    if (v.length) metrics[key] = percentile(v, b.decision.quantile)
    else reject(key)
  }
  if (realtime) {
    for (const half of [0, 1]) {
      const n = frames.length / 2
      if (
        range(n, n * half).filter((i) => !(i in invalid) && groups.has(i)).length <
        Math.ceil(n * b.valid.eachHalf)
      )
        reject('gpu half ' + half)
    }
    const input = one('input'),
      display = one('inputDisplay')
    if (
      !input ||
      !display ||
      !proof(display) ||
      display.stamp < input.stamp ||
      input.stamp < (presents[0].at(-1) ?? Infinity)
    )
      reject('first input')
    else metrics.firstInputMs = display.stamp - input.stamp
    stat('cpuMs', cpu)
    stat('gpuMs', device)
    const p95: number[] = []
    for (const v of presents) {
      if (v.length !== frames.length) {
        reject('display coverage')
        continue
      }
      p95.push(
        percentile(
          v.slice(1).map((t, i) => t - v[i]),
          b.decision.quantile,
        ),
      )
      if (v.at(-1)! - v[0] < ((frames.length - 1) * 1000) / b.fps - 1000 / Number(b.device.displayHz))
        reject('not realtime')
    }
    if (p95.length) metrics.presentMs = Math.max(...p95)
  } else if (path === 'seek') {
    stat('responseMs', response)
    stat('exactMs', exact)
  }
  return report
}

type Aggregate = { value: number; min: number; median: number; max: number; limit: number }
/** Check all run identities before folding nearest-rank time metrics or worst-case byte counts. */
export function summarize(runs: readonly RunReport[], b: Budget = budget) {
  const errors: string[] = [],
    misses: string[] = []
  const source = runs[0]?.source,
    build = runs[0]?.build,
    runIds = new Set<string>()
  const metrics: Record<string, Aggregate> = {}
  const byKey = new Map<string, number[]>()
  const order = b.apis.flatMap((api) => b.paths.map((path) => ({ api, path })))
  let i = 0
  for (let rep = 1; rep <= b.repeats; rep++) {
    for (const { api, path } of order) {
      const row = runs[i++]
      if (
        !row ||
        row.api !== api ||
        row.path !== path ||
        row.rep !== rep ||
        row.source !== source ||
        row.build !== build ||
        row.expected !== requests(path, b).length ||
        runIds.has(row.run)
      ) {
        errors.push('execution ' + i)
        continue
      }
      runIds.add(row.run)
      if (row.errors.length) errors.push(row.run + ': ' + row.errors[0])
      for (const [metric, limit] of Object.entries(b.limits[path])) {
        const key = [api, path, metric].join('.')
        const n = row.metrics[metric]
        if (!(Number.isFinite(n) && n >= 0)) {
          errors.push('metric ' + key)
          continue
        }
        if (!byKey.has(key)) byKey.set(key, [])
        const values = byKey.get(key)!
        values.push(n)
        if (values.length !== b.repeats) continue
        const median = percentile(values, 0.5),
          max = Math.max(...values)
        const value = metric.endsWith('MiB') ? max : median
        metrics[key] = { min: Math.min(...values), median, max, value, limit }
        if (value > limit) misses.push(key)
      }
    }
  }
  if (runs.length !== i) errors.push('execution count')
  return { source, build, runs, metrics, errors, misses }
}
type Summary = ReturnType<typeof summarize>
export type Trial = {
  seconds: number
  targets: readonly string[]
  hypothesis: string
  candidate?: Summary
}
/** Evaluate chronological trial records, counting aborted candidates and time before any resume. */
export function decide(
  base: Summary,
  baselineSeconds: number,
  trials: readonly Trial[] = [],
  b: Budget = budget,
) {
  const { maxAttempts, maxSeconds, seekRatio, otherRatio, guardRatio } = b.decision
  const total = trials.reduce((sum, t) => sum + t.seconds, baselineSeconds)
  let seconds = baselineSeconds
  const reports: { errors: string[]; misses: string[]; build?: string }[] = []
  const result = (decision: 'incomplete' | 'baseline' | 'candidate', reason?: string) => ({
    decision,
    reason,
    attempts: trials.length,
    seconds: total,
    reports,
  })
  const minimum = (b.frames / b.fps) * 2 * b.apis.length * b.repeats
  const minimumTime = (s: Summary) =>
    Math.max(minimum, s.runs.reduce((sum, run) => sum + (run.elapsedMs ?? 0), 0) / 1000)
  const invalidTime = (seconds: number) => !Number.isFinite(seconds) || seconds < 0
  if (invalidTime(seconds) || seconds < minimumTime(base) || seconds > maxSeconds || base.errors.length)
    return result('incomplete', 'baseline')
  if (!base.misses.length)
    return trials.length ? result('incomplete', 'unnecessary trial') : result('baseline')
  for (const [i, t] of trials.entries()) {
    const remaining = maxSeconds - seconds
    seconds += t.seconds
    const errors: string[] = [],
      misses: string[] = []
    const c = t.candidate
    reports.push({ build: c?.build, errors, misses })
    if (i >= maxAttempts || remaining < minimum || seconds > maxSeconds || invalidTime(t.seconds))
      return result('incomplete', 'budget')
    if (!c) {
      errors.push('aborted')
      continue
    }
    if (
      c.errors.length ||
      c.source !== base.source ||
      c.build === base.build ||
      t.seconds < minimumTime(c)
    ) {
      errors.push('invalid trial')
      continue
    }
    if (
      !t.hypothesis.trim() ||
      !t.targets.length ||
      base.misses.some((key) => !t.targets.includes(key)) ||
      t.targets.some((key) => !Object.hasOwn(base.metrics, key))
    )
      errors.push('targets')
    for (const [index, row] of c.runs.entries()) {
      if (!isDeepStrictEqual(Object.keys(row.invalid), Object.keys(base.runs[index].invalid)))
        errors.push(row.run + ' coverage')
    }
    const targets = new Set(t.targets)
    for (const key of targets)
      if (key.endsWith('.seek.responseMs')) targets.add(key.replace(/responseMs$/, 'exactMs'))
    for (const [key, a] of Object.entries(base.metrics)) {
      const ratio = targets.has(key)
        ? key.endsWith('.seek.exactMs')
          ? seekRatio
          : otherRatio
        : guardRatio
      if (!(c.metrics[key]?.value <= Math.min(a.limit, a.value * ratio))) misses.push(key)
    }
    if (!errors.length && !misses.length)
      return i + 1 === trials.length
        ? result('candidate')
        : result('incomplete', 'trial after acceptance')
  }
  return result('incomplete', 'no verified candidate')
}

/** Read consecutive runs from raw newline-delimited files without trusting producer summaries. */
export async function readLogs(files: readonly string[]) {
  const hashes: Record<string, string> = {}
  const runs: RunReport[] = []
  let group: Row[] = []
  function flush() {
    if (group.length) runs.push(verifyRun(group))
    group = []
  }
  for (const file of files) {
    const hash = createHash('sha256')
    const stream = createReadStream(file)
    stream.on('data', (data) => hash.update(data))
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      const row = JSON.parse(line) as Row
      if (group.length && group[0].run !== row.run) flush()
      group.push(row)
    }
    hashes[file] = hash.digest('hex')
  }
  flush()
  return { hashes, ...summarize(runs) }
}

interface Series {
  baseline: { files: string[]; seconds: number }
  trials: { files?: string[]; seconds: number; targets: string[]; hypothesis: string }[]
}
/** Include incomplete and rejected trials in a cumulative decision using files relative to the series. */
export async function readSeries(path: string) {
  const series: Series = JSON.parse(readFileSync(path, 'utf8'))
  const read = (files: string[]) => readLogs(files.map((file) => resolve(dirname(path), file)))
  const base = await read(series.baseline.files),
    trials: Trial[] = []
  for (const t of series.trials)
    trials.push({ ...t, candidate: t.files ? await read(t.files) : undefined })
  return { base, trials, ...decide(base, series.baseline.seconds, trials) }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const files = process.argv.slice(2)
  if (!files.length) throw new Error('Specify chronological JSONL files or --series manifest.json')
  const report = files[0] === '--series' ? await readSeries(files[1]) : await readLogs(files)
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  if (
    'decision' in report
      ? report.decision === 'incomplete'
      : report.errors.length || report.misses.length
  )
    process.exitCode = 1
}
