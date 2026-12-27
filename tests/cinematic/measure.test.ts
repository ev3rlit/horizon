import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  collector,
  type Event,
  type Path,
  type Meta,
  type Row,
} from '../../scripts/cinematic/measure.js'
import {
  budget,
  decide,
  occupied,
  percentile,
  readLogs,
  requests,
  summarize,
  verifyRun,
  type RunReport,
} from '../../scripts/cinematic/verify-measure.js'

// Manufactured observations exercise the offline reader only. They are never a benchmark.
const header = (path: Path): Meta => ({
  path,
  run: 'model',
  api: 'webgpu',
  build: 'engine',
  source: 'inputs',
  deviceGeneration: 1,
  seed: 71,
  rep: 1,
})
function model(path: Path) {
  const rows: Row[] = []
  const meta = { ...header(path), run: 'model' }
  const write = (phase: Event['phase'], stamp: number, event: Partial<Event> = {}) =>
    rows.push({ ...meta, seq: 0, frame: 0, view: 'main', phase, stamp, ...event })
  write('start', 0, {
    device: budget.device,
    size: budget.size,
    guestSize: budget.guestSize,
    fresh: true,
    hardware: true,
    foreground: true,
    scale: 1,
    scene: budget.scene,
    take: budget.take,
    fps: 24,
  })
  write('read', 1, { bytes: 2 ** 20 })
  write('upload', 2, { bytes: 2 ** 19 })
  write('alloc', 3, { bytes: 2 ** 20, id: 'gpu' })
  write('alloc', 4, { bytes: 2 ** 21, id: 'stage' })
  write('free', 5, { id: 'stage' })
  if (path === 'capture') {
    write('readback', 7, { bytes: 128 })
    write('write', 8, { bytes: 64 })
  }
  write('alloc', 6, { bytes: 2 ** 20, id: 'cpu' })
  if (path !== 'capture') {
    write('cold', 8, { proof: 'compositor/0' })
    write('warm', 10, { frames: 120 })
  }
  let end = 10
  for (const [seq, frame] of requests(path).entries()) {
    const ts = 20 + seq * (1000 / 24)
    const base = { seq, frame },
      element = { ...base, submission: seq + 1 }
    if (path === 'capture') write('verify', ts, { ...base, proof: 'file/' + frame, samples: 4 })
    else {
      write('request', ts, base)
      write('cpu', ts + 4, {
        ...base,
        intervals: [
          [ts, ts + 3],
          [ts + 1, ts + 4],
        ],
      })
      write('submit', ts + 4, element)
      write('complete', ts + 12, element)
      write('gpu', ts + 13, {
        ...element,
        intervals: [
          [1, 6],
          [2, 7],
        ],
        disjoint: false,
      })
      if (path === 'seek')
        write('display', ts + 14, { ...element, proof: 'placeholder/' + seq, exact: false })
      write('display', ts + 20, { ...element, proof: 'main/' + seq, exact: true })
      if (path === 'pair')
        write('display', ts + 22, { ...element, view: 'guest', proof: 'guest/' + seq, exact: true })
    }
    end = ts + 22
  }
  if (path === 'play' || path === 'pair') {
    write('input', end + 1)
    write('inputDisplay', end + 9, { proof: 'retake' })
  }
  write('end', end + 10, { quality: true, completeBytes: true, proof: 'quality-report' })
  return rows
}

test('04 reader · CPU and GPU union, interval identity and nearest rank without trimming', () => {
  assert.equal(
    occupied([
      [8, 9],
      [4, 7],
      [1, 5],
      [4, 6],
    ]),
    7,
  )
  assert.equal(occupied([[8, 7]]), undefined)
  assert.equal(occupied([[0, NaN]]), undefined)
  assert.equal(
    percentile(
      Array.from({ length: 100 }, (_, i) => 100 - i),
      0.95,
    ),
    95,
  )
  assert.throws(() => percentile([], 1))
  assert.equal(requests('seek').length, 100)
  assert.equal(requests('seek')[12], 17)
  assert.deepEqual(requests('capture').slice(-2), [2614, 2615])
  const rows = model('pair')
  const report = verifyRun(rows)
  assert.deepEqual(report.errors, [])
  assert.equal(report.expected, 2880)
  assert.equal(report.metrics.gpuMs, 6)
  assert.equal(report.metrics.cpuMs, 4)
  assert.equal(report.metrics.firstInputMs, 8)
  assert.equal(report.metrics.peakMiB, 3)
  assert.equal(report.metrics.readMiB, 1)
  assert.equal(report.metrics.uploadMiB, 0.5)
  assert.ok(report.metrics.presentMs > 41 && report.metrics.presentMs < 42)
  const timers = rows.filter((r) => r.phase === 'gpu')
  for (const r of timers.slice(0, 72)) r.disjoint = true
  assert.deepEqual(verifyRun(rows).errors, [])
  timers[72].deviceGeneration++
  const bad = verifyRun(rows)
  assert.ok(bad.errors.includes('gpu half 0'))
  assert.equal(bad.invalid[72], 'generation')
  timers[73].intervals = [[0, 9]]
  timers[74].stamp += 2010
  timers[75].frame++
  timers[76].intervals = [[5, 1]]
  rows.push(timers[77])
  const reasons = verifyRun(rows).invalid
  assert.deepEqual(
    [73, 74, 75, 76, 77].map((i) => reasons[i]),
    ['wall', 'resolution', 'identity', 'invalid', 'duplicate'],
  )
  const gl = verifyRun(rows.map((row) => ({ ...row, api: 'webgl2' })))
  assert.equal(gl.invalid[100], 'invalid')
  assert.ok(verifyRun(rows.filter((r) => r.view !== 'guest')).errors.length)
})

test('04 reader · missing evidence is distinct from a measured miss', () => {
  const seek = model('seek')
  const report = verifyRun(seek)
  assert.deepEqual(report.errors, [])
  assert.equal(report.metrics.responseMs, 14)
  assert.equal(report.metrics.exactMs, 20)
  assert.ok(verifyRun(seek.filter((r) => r.phase !== 'upload')).errors.includes('byte coverage'))
  assert.ok(
    verifyRun(seek.filter((r) => !(r.phase === 'display' && r.exact && r.seq === 0))).errors.length,
  )
  const capture = model('capture')
  assert.deepEqual(verifyRun(capture).errors, [])
  assert.ok(verifyRun(capture.filter((r) => r.seq !== 1)).errors.length)
  capture[0].hardware = false
  assert.ok(verifyRun(capture).errors.includes('profile'))
})

const runs = (build: string): RunReport[] =>
  Array.from({ length: budget.repeats }, (_, i) =>
    budget.apis.flatMap((api) =>
      budget.paths.map((path) => ({
        run: [build, api, path, i].join('/'),
        build,
        api,
        path,
        rep: i + 1,
        source: 'inputs',
        expected: requests(path).length,
        errors: [],
        invalid: {},
        metrics: Object.fromEntries(
          Object.entries(budget.limits[path]).map(([key, limit]) => [key, limit / 2]),
        ),
      })),
    ),
  ).flat()

test('04 reader · 40-run order, per-API median, byte maximum, ratios, guard and cumulative limits', () => {
  const baseline = runs('base')
  assert.equal(decide(summarize(baseline), 2500).decision, 'baseline')
  assert.ok(summarize(baseline.slice(1)).errors.length)
  for (const r of baseline)
    if (r.path === 'seek' && r.api === 'webgpu') {
      r.metrics.exactMs = 253 + r.rep
      r.metrics.readMiB = r.rep
    }
  const base = summarize(baseline)
  const target = 'webgpu.seek.exactMs'
  assert.deepEqual(base.metrics[target], { limit: 250, value: 256, median: 256, min: 254, max: 258 })
  assert.equal(base.metrics['webgpu.seek.readMiB'].value, 5)
  const improved = structuredClone(baseline)
  for (const r of improved) {
    r.build = 'better'
    if (r.path === 'seek' && r.api === 'webgpu') r.metrics.exactMs = 256 * 0.9
  }
  const trial = () => ({
    targets: [target],
    hypothesis: 'preload',
    seconds: 2600,
    candidate: summarize(improved),
  })
  assert.equal(decide(base, 2500, [trial()]).decision, 'candidate')
  assert.equal(decide(base, 4700, [trial()]).reason, 'budget')
  assert.equal(
    decide(base, 2500, [{ ...trial(), candidate: undefined, seconds: 500 }, trial()]).attempts,
    2,
  )
  assert.equal(
    decide(base, 2500, [...Array(3).fill({ ...trial(), candidate: undefined, seconds: 1 }), trial()])
      .reason,
    'budget',
  )
  improved[0].invalid[8] = 'missing'
  assert.equal(decide(base, 2500, [trial()]).decision, 'incomplete')
  improved[0].invalid = {}
  improved[0].metrics.readMiB *= 1.06
  assert.deepEqual(decide(base, 2500, [trial()]).reports[0].misses, ['webgpu.play.readMiB'])
  improved[0].metrics.readMiB /= 1.06
  for (const r of improved) if (r.path === 'seek' && r.api === 'webgpu') r.metrics.exactMs = 231
  assert.deepEqual(decide(base, 2500, [trial()]).reports[0].misses, [target])
})

test('04 handoff · detached logs, exclusive CLI output and cross-checked raw file fingerprint', async () => {
  const log = collector(header('capture'))
  const raw = model('capture')
  raw.forEach(log.tick)
  raw[0].device = {}
  assert.deepEqual(verifyRun(log.rows()).errors, [])
  const dir = mkdtempSync(join(tmpdir(), 'cinema-reader-'))
  try {
    const meta = join(dir, 'meta.json'),
      file = join(dir, 'run.jsonl')
    writeFileSync(meta, JSON.stringify(header('capture')))
    const collect = () =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          fileURLToPath(new URL('../../scripts/cinematic/collect.ts', import.meta.url)),
          meta,
          file,
        ],
        { input: log.jsonl(), encoding: 'utf8' },
      )
    const child = collect()
    assert.equal(child.status, 0, child.stderr)
    assert.notEqual(collect().status, 0)
    const actual = await readLogs([file])
    assert.equal(actual.hashes[file], JSON.parse(child.stdout).sha256)
    assert.deepEqual(actual.runs[0].errors, [])
    assert.ok(actual.errors.includes('execution count'))
    const read = (...args: string[]) =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          fileURLToPath(new URL('../../scripts/cinematic/verify-measure.ts', import.meta.url)),
          ...args,
        ],
        { encoding: 'utf8' },
      )
    const single = read(file)
    assert.equal(single.status, 1, single.stderr)
    assert.deepEqual(JSON.parse(single.stdout), actual)
    const manifest = join(dir, 'series.json')
    writeFileSync(
      manifest,
      JSON.stringify({ baseline: { files: ['run.jsonl'], seconds: 1 }, trials: [] }),
    )
    const incomplete = read('--series', manifest)
    assert.equal(incomplete.status, 1, incomplete.stderr)
    assert.equal(JSON.parse(incomplete.stdout).decision, 'incomplete')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
