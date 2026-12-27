// The recording device and 03 functional captures never enter the hardware ledger.
// One call reserves at most one attempt. Offline replay does not accept a runner.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { acquireLock, type Api } from '../measure-evidence.js'
import { host, load, save, type Config } from '../p3-measure-ledger.js'
import limits from '../../../docs/features/procedural-modeling/verification/v3/design/limits.json' with { type: 'json' }

type Writes = { created: number; geometryBytes: number }
export type RallySamples = {
  device: typeof limits.device
  adapter: string
  warmup: number
  frameMs: number[]
  pairs: { index: number; errorPx: number; matches: number; openings: boolean; level: number }[]
  steering: (Writes & { angle: number })[]
  paint: Writes
  edits: { mm: number; previewMs: number; fullMs: number }[]
  peakVehicleBytes: number
  sharedBytes: number
  quality: boolean
  /** Evidence paths relative to the attempt, excluding the ledger's own files. */
  files: string[]
}
type Attempt = { api: Api; slot: number; dir: string; build: string; step: (name: string) => void }
type Capture = (attempt: Attempt) => Promise<RallySamples>
type Reservation = Omit<Attempt, 'step' | 'dir'> & { started: string }
type Run = Reservation & {
  status: 'running' | 'failed' | 'complete'
  step: string
  error?: string
  files?: Record<string, string>
  p95?: ReturnType<typeof p95>
}
type Frozen = {
  kind: 'hardware' | 'simulation'
  config: Config
  series: string
  inputs: string
}
const apis: Api[] = ['webgl2', 'webgpu']
const batchSize = apis.length * limits.rounds
const metrics = ['frameMs', 'previewMs', 'fullMs'] as const
const count = limits.samples
const digest = (path: string | URL) => createHash('sha256').update(readFileSync(path)).digest('hex')
const series = limits.series
const trial = (root: string, slot: number) => join(root, series + '-' + slot)
const freeze = (root: string) => join(root, series + '.json')
const journal = (root: string) => join(root, series + '.ndjson')
const inputs = () =>
  ['limits', 'datum']
    .map((name) =>
      digest(
        new URL(
          '../../../docs/features/procedural-modeling/verification/v3/design/' + name + '.json',
          import.meta.url,
        ),
      ),
    )
    .join('/')
const positive = (n: number) => Number.isFinite(n) && n > 0

function percentile(values: number[], n: number) {
  assert.ok(
    Array.isArray(values) && values.length === n && Array.from(values).every(positive),
    'Missing or invalid timing sample',
  )
  return values.toSorted((a, b) => a - b)[Math.ceil(0.95 * n) - 1]
}
function noGeometry(writes: Writes) {
  assert.equal(writes.created, limits.poseMeshCount, 'Rebuilt mesh')
  assert.equal(writes.geometryBytes, limits.poseGeometryBytes, 'Geometry uploaded')
}

/** Recompute the nearest-rank values from raw measurements only after all invariants pass. */
function p95(raw: RallySamples) {
  assert.deepEqual(raw.device, limits.device, 'Unexpected device or browser')
  assert.ok(
    raw.adapter.trim() && !/software|llvmpipe|swiftshader/i.test(raw.adapter),
    'Hardware adapter required',
  )
  assert.equal(raw.warmup, count.warmup)
  assert.equal(raw.quality, true, 'Functional or quality check failed')
  assert.ok(
    Number.isSafeInteger(raw.peakVehicleBytes) &&
      raw.peakVehicleBytes > 0 &&
      raw.peakVehicleBytes <= limits.maxVehicleBytes,
    'Vehicle allocation limit',
  )
  assert.ok(
    Number.isSafeInteger(raw.sharedBytes) && raw.sharedBytes >= 0,
    'Shared resource count required',
  )
  noGeometry(raw.paint)
  assert.equal(raw.steering.length, count.steering)
  for (const [i, s] of raw.steering.entries()) {
    assert.equal(s.angle, i % 2 === 0 ? limits.steerRad : 0)
    noGeometry(s)
  }
  assert.equal(raw.pairs.length, count.reference)
  assert.equal(raw.pairs.length, count.automatic)
  let previous = 0,
    coarse = false,
    returned = false
  for (const [i, p] of raw.pairs.entries()) {
    assert.equal(p.index, i, 'Missing or reordered frame')
    assert.equal(p.matches, 45, 'Selection mismatch')
    assert.equal(p.openings, true, 'Lost opening')
    assert.ok(
      p.errorPx >= 0 && p.errorPx <= limits.maxLodPx && Number.isFinite(p.errorPx),
      'LOD contour error',
    )
    assert.ok(Number.isSafeInteger(p.level) && p.level >= 0 && p.level <= 2)
    if (i && p.level > previous) coarse = true
    if (coarse && p.level < previous) returned = true
    previous = p.level
  }
  assert.ok(returned, 'Never coarsened and returned')
  for (const [i, e] of raw.edits.entries()) {
    assert.equal(e.mm, i % 2 === 0 ? limits.editMm : 0)
    assert.ok(e.previewMs <= e.fullMs, 'Preview appeared after final')
  }
  return {
    frameMs: percentile(raw.frameMs, count.frameMs),
    previewMs: percentile(
      raw.edits.map((row) => row.previewMs),
      count.previewMs,
    ),
    fullMs: percentile(
      raw.edits.map((row) => row.fullMs),
      count.fullMs,
    ),
  }
}

function evidence(dir: string, files: string[]) {
  assert.ok(
    Array.isArray(files) && files.length > 0 && new Set(files).size === files.length,
    'Missing or duplicate capture files',
  )
  const entries = ['samples.json', ...files].map((name) => {
    const path = resolve(dir, name)
    assert.ok(
      path.startsWith(dir + sep) && path === dir + sep + name && path === realpathSync(path),
      'External evidence path',
    )
    const s = statSync(path)
    assert.ok(s.isFile() && s.size > 0, 'Empty evidence')
    return [name, digest(path)]
  })
  const result = Object.fromEntries(entries)
  assert.equal(Object.keys(result).length, entries.length)
  return result
}

function aggregate(runs: Run[]) {
  assert.equal(runs.length, batchSize)
  return apis.flatMap((api) =>
    metrics.map((metric) => {
      const values = runs.filter((r) => r.api === api).map((r) => r.p95![metric])
      assert.equal(values.length, limits.rounds)
      const [min, median, max] = values.toSorted((a, b) => a - b)
      return { api, metric, values, min, median, max, pass: median <= limits.maxP95Ms[metric] }
    }),
  )
}
type Group = { build: string; measures: ReturnType<typeof aggregate>; accepted: boolean }
function improves(next: Group['measures'], old: Group['measures']) {
  return (
    old.every((v, i) => (v.pass ? next[i].pass : next[i].median <= v.median)) &&
    old.some((v, i) => !v.pass && next[i].median < v.median)
  )
}

/** Verify the append-only reservation history against each independent receipt. */
function replay(root: string, kind: Frozen['kind']) {
  const pinned = load<Frozen>(freeze(root))
  assert.equal(pinned.kind, kind)
  assert.equal(pinned.series, series)
  assert.equal(pinned.inputs, inputs(), 'Design input changed')
  assert.deepEqual(apis, limits.backends)
  assert.equal(limits.maxAttempts, batchSize * (limits.maxCandidates + 1))
  const rows: Reservation[] = existsSync(journal(root))
    ? readFileSync(journal(root), 'utf8')
        .trimEnd()
        .split('\n')
        .map((x) => JSON.parse(x))
    : []
  const used = rows.length
  assert.ok(used <= limits.maxAttempts, 'Exceeded trial limit')
  const names = readdirSync(root).filter((x) => new RegExp('^' + series + '-[0-9]+$').test(x))
  assert.equal(names.length, used, 'Missing attempt directory or reservation')
  const runs: Run[] = []
  const groups: Group[] = []
  const adapters = new Map<Api, string>()
  let chosen: Group | undefined
  let stopped: Run | undefined
  for (const [i, row] of rows.entries()) {
    const slot = i + 1,
      api = apis[i % apis.length]
    assert.equal(row.slot, slot)
    assert.equal(row.api, api)
    assert.ok(!chosen?.measures.every((m) => m.pass), 'Run after success')
    if (!i) assert.equal(row.build, pinned.config.build)
    if (i % batchSize) assert.equal(row.build, rows[i - 1].build, 'Build changed mid-batch')
    else assert.ok(!groups.some((g) => g.build === row.build), 'Repeated build')
    const dir = trial(root, slot)
    assert.equal(realpathSync(dir), dir)
    const run = load<Run>(join(dir, 'run.json'))
    assert.deepEqual(
      { slot: run.slot, api: run.api, build: run.build, started: run.started },
      row,
      'Altered reservation',
    )
    if (run.status !== 'complete') {
      assert.ok(run.status === 'failed' || run.status === 'running')
      assert.equal(slot, used, 'Attempt after interrupted trial')
      stopped = run
      break
    }
    const samples = load<RallySamples>(join(dir, 'samples.json'))
    assert.deepEqual(run.files, evidence(dir, samples.files), 'Changed capture files')
    assert.deepEqual(run.p95, p95(samples), 'Changed p95')
    if (!adapters.has(api)) adapters.set(api, samples.adapter)
    assert.equal(samples.adapter, adapters.get(api), 'Changed graphics adapter')
    runs.push(run)
    if (slot % batchSize === 0) {
      const measures = aggregate(runs.slice(-batchSize))
      const accepted =
        !chosen || (improves(measures, chosen.measures) && improves(measures, groups[0].measures))
      const group = { build: row.build, measures, accepted }
      groups.push(group)
      if (accepted) chosen = group
    }
  }
  const status = stopped
    ? 'incomplete'
    : chosen?.measures.every((m) => m.pass)
      ? 'complete'
      : used === limits.maxAttempts
        ? 'exhausted'
        : used % batchSize === 0 && used
          ? 'improve'
          : 'pending'
  return {
    status,
    used,
    remaining: limits.maxAttempts - used,
    chosen: chosen?.build,
    groups,
    stopped,
    pinned,
    adapters: Object.fromEntries(adapters),
    active: used % batchSize ? rows.at(-1)?.build : undefined,
  }
}

/** One ledger per series. Simulation receipts cannot pass hardware verification. */
function ledger(kind: Frozen['kind'], readHost: (root: string) => Config) {
  const verify = (path: string) => replay(realpathSync(path), kind)
  async function measure(path: string, build: string, capture: Capture) {
    const root = realpathSync(path)
    const release = acquireLock(join(root, '.measure.lock'), { pid: process.pid, series })
    try {
      const config = readHost(root)
      assert.equal(build, config.build, 'Requested build differs from HEAD')
      if (!existsSync(freeze(root))) {
        assert.ok(!existsSync(journal(root)), 'Missing freeze')
        save(freeze(root), { kind, config, series, inputs: inputs() })
      }
      const state = verify(root)
      assert.deepEqual(config, { ...state.pinned.config, build }, 'Measurement environment changed')
      assert.ok(
        state.status === 'pending' || state.status === 'improve',
        'Cannot resume ' + state.status,
      )
      if (state.active) assert.equal(state.active, build, 'Build changed mid-batch')
      else if (!state.used) assert.equal(build, state.pinned.config.build)
      else assert.ok(!state.groups.some((g) => g.build === build), 'Repeated build')
      const slot = state.used + 1,
        api = apis[state.used % apis.length]
      const dir = trial(root, slot)
      const reservation: Reservation = { api, slot, build, started: new Date().toISOString() }
      // Reserve before invoking the client, including the GPU lock and browser probe.
      appendFileSync(journal(root), JSON.stringify(reservation) + '\n', { flush: true })
      mkdirSync(dir)
      const run: Run = { ...reservation, status: 'running', step: 'reserved' }
      const receipt = join(dir, 'run.json')
      save(receipt, run)
      function step(name: string) {
        run.step = name
        const pending = join(dir, 'pending.json')
        save(pending, run)
        renameSync(pending, receipt)
      }
      try {
        const samples = await capture({ api, slot, dir, build, step })
        step('validate')
        save(join(dir, 'samples.json'), samples)
        run.files = evidence(dir, samples.files)
        run.p95 = p95(samples)
        if (state.adapters[api])
          assert.equal(samples.adapter, state.adapters[api], 'Changed graphics adapter')
        assert.deepEqual(readHost(root), config, 'Build or equipment changed during capture')
        run.status = 'complete'
        step('done')
        return verify(root)
      } catch (error) {
        run.error = String(error)
        run.status = 'failed'
        step(run.step)
        throw error
      }
    } finally {
      release()
    }
  }
  return { measure, verify }
}

const hardware = ledger('hardware', (root) => {
  const config = host(root)
  assert.equal(config.platform, 'darwin')
  assert.equal(config.arch, 'arm64')
  assert.equal(config.cpu, limits.device.chip)
  assert.equal(config.memory / 2 ** 30, limits.device.memoryGiB)
  assert.equal(config.node, 'v' + limits.device.node)
  assert.equal(
    'macOS ' + execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
    limits.device.os,
  )
  return config
})
export const measureRally = hardware.measure
export const verifyRally = hardware.verify
export const simulatedLedger = (readConfig: (root: string) => Config) => ledger('simulation', readConfig)
