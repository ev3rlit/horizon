// Read-only replay. The command writes JSON to stdout so the observations stay immutable.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const round = (v) => Number(v.toFixed(5))
export function quantiles(input) {
  const a = input.slice().sort((x, y) => x - y)
  assert.ok(a.every((x) => Number.isFinite(x) && x >= 0))
  const q = (p) => (a.length ? round(a[Math.ceil(p * a.length) - 1]) : null)
  return {
    n: a.length,
    p50: q(0.5),
    p95: q(0.95),
    mean: a.length ? round(a.reduce((n, x) => n + x, 0) / a.length) : null,
  }
}
export function measure(raw) {
  const { rows, observations, warm, frames, width, height, wall } = raw
  assert.equal(rows.length, warm + frames)
  assert.ok(wall > 0)
  const measured = rows.slice(warm)
  const joins = new Map(),
    submitted = new Set()
  for (const [i, r] of rows.entries()) {
    assert.equal(r.n, i - warm)
    assert.equal(r.time, Math.max(0, r.n + 1) / 60)
    for (const name of ['render', 'output', 'canvas']) assert.deepEqual(r[name], [width, height])
    assert.equal(r.submission.length, 1)
    const [key] = r.submission
    assert.ok(Number.isInteger(key) && !submitted.has(key))
    submitted.add(key)
    if (r.n >= 0) assert.ok(r.complete >= r.submitted)
  }
  for (const obs of observations) {
    assert.ok(submitted.has(obs.frame), 'orphan timing')
    assert.ok(!joins.has(obs.frame), 'duplicate timing')
    joins.set(obs.frame, obs)
  }
  const gpu = [],
    missing = {}
  for (const r of measured) {
    const obs = joins.get(r.submission[0])
    if (obs && Number.isFinite(obs.gpu) && obs.gpu >= 0 && !obs.missing) gpu.push(obs.gpu)
    else {
      const reason = obs?.missing ?? 'absent'
      missing[reason] = (missing[reason] ?? 0) + 1
    }
  }
  const submittedTiles = new Map(),
    occupied = new Map()
  const capacity = Math.ceil(width / 16) * Math.ceil(height / 16)
  for (const { metrics: m } of measured) {
    const v = 'render.geometry.virtual.rasterCounts.'
    const active = m[v + 'activeTiles']
    if (active !== undefined) {
      const requested = m[v + 'requestedTiles'],
        limit = m[v + 'capacity'],
        overflow = m[v + 'overflow']
      assert.equal(active, requested <= limit ? requested : 0)
      assert.equal(overflow, Number(requested > limit))
      assert.ok(active <= capacity && m[v + 'pixels'] <= active * 256)
      submittedTiles.set(m[v + 'frame'], { active, overflow, requested })
    }
    const used = m['render.lighting.tileDraw.instances']
    if (used !== undefined) {
      assert.ok(used >= 0 && used <= capacity)
      occupied.set(m['render.lighting.tileDraw.frame'], used)
    }
  }
  const median = (arr) => quantiles(arr).p50
  const counter = (k) =>
    median(measured.flatMap((r) => (r.metrics[k] === undefined ? [] : [r.metrics[k]])))
  const geometry = measured.at(-1).geometry
  return {
    gpu: quantiles(gpu),
    missing,
    cpu: quantiles(measured.map((r) => r.cpu)),
    wallPerFrame: round(wall / frames),
    throughput: round((frames * 1000) / wall),
    passes: median(measured.map((r) => r.passes)),
    draws: counter('render.draw.calls'),
    uploadedBytes: counter('render.streaming.upload.bytes'),
    ...(geometry && {
      geometry: {
        path: geometry.path,
        resident: geometry.resident,
        pending: geometry.pending,
        selectedTriangles: geometry.selectedTriangles,
      },
    }),
    ...(occupied.size && {
      lighting: { totalTiles: capacity, usedTiles: quantiles([...occupied.values()]) },
    }),
    ...(submittedTiles.size && {
      raster: {
        totalTiles: capacity,
        active: quantiles([...submittedTiles.values()].map((r) => r.active)),
        overflow: [...submittedTiles.values()].filter((r) => r.overflow).length,
        fullClearBytes: width * height * 8,
        clearedBytes: quantiles([...submittedTiles.values()].map((r) => r.active * 256 * 8)),
      },
    }),
  }
}
export function difference(a, b) {
  const { width, height } = a
  assert.equal(b.width, width)
  assert.equal(b.height, height)
  const pixels = width * height,
    hist = new Uint32Array(256)
  let absolute = 0,
    squares = 0,
    changed = 0,
    max = 0,
    over2 = 0
  const ranges = [
    [255, 0],
    [255, 0],
  ]
  for (let p = 0; p < pixels; p++) {
    let d = 0
    for (let k = 0; k < 3; k++) {
      const i = 4 * p + k,
        x = a.data[i],
        y = b.data[i]
      const v = Math.abs(x - y)
      absolute += v
      squares += v * v
      d = Math.max(v, d)
      ranges[0][0] = Math.min(ranges[0][0], x)
      ranges[0][1] = Math.max(ranges[0][1], x)
      ranges[1][0] = Math.min(ranges[1][0], y)
      ranges[1][1] = Math.max(ranges[1][1], y)
    }
    hist[d]++
    if (d > 0) changed++
    if (d > 2) over2++
    max = Math.max(max, d)
  }
  assert.ok(
    ranges.every(([lo, hi]) => hi - lo > 1),
    'blank frame',
  )
  let p99 = 0,
    acc = hist[0]
  while (acc < pixels * 0.99) acc += hist[++p99]
  return {
    pixels,
    changed,
    over2,
    over2Percent: round((over2 * 100) / pixels),
    p99,
    max,
    meanAbsolute: round(absolute / (3 * pixels)),
    rmse: round(Math.sqrt(squares / (3 * pixels))),
    ranges,
  }
}
const change = (before, after) =>
  before > 0 && after != null ? round((after / before - 1) * 100) : null
export function verdict(dir) {
  const bytes = (name) => readFileSync(join(dir, name))
  const json = (name) => JSON.parse(bytes(name))
  const reservation = json('reservation.json'),
    env = json('environment.json')
  const ledger = bytes('ledger.ndjson')
    .toString()
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
  assert.equal(ledger.length, reservation.cells.length * 2)
  const rows = {},
    runs = new Map()
  for (const [i, c] of reservation.cells.entries()) {
    const name = [c.api, 'D' + String(c.id).padStart(2, '0'), c.height].join('-'),
      tag = name + '-' + c.version
    const start = ledger[2 * i],
      done = ledger[2 * i + 1]
    assert.deepEqual([start.tag, start.status, done.tag, done.status], [tag, 'started', tag, 'done'])
    const log = bytes(tag + '.json.gz')
    assert.equal(sha(log), done.raw)
    const raw = JSON.parse(gunzipSync(log))
    for (const k of ['width', 'height', 'warm', 'frames', 'api', 'id']) assert.equal(raw[k], c[k])
    const frame = bytes(tag + '.png')
    assert.equal(sha(frame), done.png)
    const png = PNG.sync.read(frame)
    assert.deepEqual([png.width, png.height], [c.width, c.height])
    const pair = (rows[name] ??= { adapter: raw.gpu })
    assert.equal(pair.adapter, raw.gpu)
    pair[c.version] = measure(raw)
    const sequence = raw.rows.map(({ n, time, eye, target, fov, iso }) => ({
      n,
      time,
      eye,
      target,
      fov,
      iso,
    }))
    if (!runs.has(name)) runs.set(name, { png, sequence })
    else {
      const other = runs.get(name)
      assert.deepEqual(sequence, other.sequence, 'camera or time mismatch ' + name)
      pair.camera = sha(JSON.stringify(sequence))
      pair.image = c.version === 'after' ? difference(other.png, png) : difference(png, other.png)
      const { before: x, after: y } = pair
      pair.changePercent = {
        wallPerFrame: change(x.wallPerFrame, y.wallPerFrame),
        cpuP50: change(x.cpu.p50, y.cpu.p50),
        gpuP50: x.gpu.n === c.frames && y.gpu.n === c.frames ? change(x.gpu.p50, y.gpu.p50) : null,
        gpuP95: x.gpu.n === c.frames && y.gpu.n === c.frames ? change(x.gpu.p95, y.gpu.p95) : null,
      }
      runs.delete(name)
    }
  }
  if (!reservation.diagnostic) assert.equal(runs.size, 0)
  return {
    stage: reservation.stage,
    diagnostic: reservation.diagnostic,
    env,
    source: reservation.source,
    reference: reservation.reference,
    rows,
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  console.log(JSON.stringify(verdict(process.argv[2]), null, 2))
