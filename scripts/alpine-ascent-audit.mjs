// Check the moving centre of the lens in renderer PNGs, before MP4 compression.
// The previous patch is projected onto a flat surface through the aiming point.
// This is a diagnostic for changes during the ascent, not optical ground truth.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const path = process.env.OUT ?? 'artifacts/alpine-ascent'
const data = JSON.parse(await readFile(join(path, 'motion.json'), 'utf8'))
const evidence = JSON.parse(
  await readFile(process.env.ALPINE_EVIDENCE ?? 'docs/measurements/ta/alpine/evidence.json', 'utf8'),
)
const scene = evidence.worlds[data.id]
assert.equal(scene.sha256, data.document)
assert.equal(data.width, evidence.settings.width)
assert.equal(data.height, evidence.settings.height)
const end = 22 * data.fps
const w = 320,
  h = 180,
  n = w * h,
  cx = (w - 1) / 2,
  cy = (h - 1) / 2
const hash = (b) => createHash('sha256').update(b).digest('hex')
const round = (x) => Number(x.toFixed(5))
function stats(values) {
  const xs = values.toSorted((a, b) => a - b)
  const q = (p) => xs[Math.ceil(p * xs.length) - 1]
  return { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) }
}
function metrics(bytes, previous, now, ratio) {
  let sum = 0,
    sum2 = 0,
    chroma = 0,
    edge = 0,
    diff = 0,
    k = 0
  for (let i = 0; i < n; i++) {
    const r = bytes[i * 3],
      g = bytes[i * 3 + 1],
      b = bytes[i * 3 + 2]
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    now[i] = y
    sum += y
    sum2 += y * y
    chroma += g - 0.5 * (r + b)
    if (i >= w && i % w > 0) edge += ((y - now[i - 1]) ** 2 + (y - now[i - w]) ** 2) * 0.5
  }
  if (previous) {
    for (let j = 3; j < h - 3; j++)
      for (let i = 4; i < w - 4; i++) {
        const x = cx + (i - cx) * ratio,
          y = cy + (j - cy) * ratio
        const a = Math.floor(x),
          b = Math.floor(y),
          i0 = b * w + a
        const u = x - a,
          v = y - b
        const predicted =
          (previous[i0] * (1 - u) + previous[i0 + 1] * u) * (1 - v) +
          (previous[i0 + w] * (1 - u) + previous[i0 + w + 1] * u) * v
        diff += Math.abs(predicted - now[j * w + i])
        k++
      }
  }
  const luma = sum / n
  return {
    luma: round(luma),
    chroma: round(chroma / n),
    rms: round(Math.sqrt(Math.max(0, sum2 / n - luma * luma))),
    edge: round(Math.sqrt(edge / ((w - 1) * (h - 1)))),
    residual: k ? round(diff / k) : null,
  }
}
const report = {
  world: data.id,
  sha256: data.document,
  width: w,
  height: h,
  first: 0,
  last: end,
  modes: {},
}
const samples = {}
for (const mode of ['instanced', 'hybrid']) {
  const frames = data.versions[mode].frames
  assert.equal(frames.length, data.count)
  for (const [i, row] of frames.entries()) {
    assert.equal(row.frame, i)
    const ref = data.versions.instanced.frames[i]
    assert.deepEqual([row.pose, row.seconds, row.clearance], [ref.pose, ref.seconds, ref.clearance])
    assert.equal(row.pose.fov, 47)
    assert.ok(Math.abs(row.seconds - i / data.fps) < 1e-6)
    if (i > 0 && i <= end) assert.ok(row.clearance > frames[i - 1].clearance)
    assert.equal(hash(await readFile(join(path, mode, String(i).padStart(4, '0') + '.png'))), row.sha256)
  }
  const bytes = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-xerror',
      '-threads',
      '4',
      '-framerate',
      String(data.fps),
      '-i',
      join(path, mode, '%04d.png'),
      '-frames:v',
      String(end + 1),
      '-vf',
      'crop=320:180',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { maxBuffer: 3 * n * (end + 2) },
  )
  assert.equal(bytes.length, 3 * n * (end + 1))
  let prev = null,
    next = new Float32Array(n)
  const rows = (samples[mode] = [])
  for (let i = 0; i <= end; i++) {
    const { clearance, seconds } = frames[i]
    const ratio = i ? clearance / frames[i - 1].clearance : 1
    assert.ok(ratio >= 1 && ratio < 1.022)
    const m = metrics(bytes.subarray(3 * n * i, 3 * n * (i + 1)), prev, next, ratio)
    assert.ok(Object.values(m).every((t) => Number.isFinite(t) || (!i && t === null)))
    rows.push({ i, clearance: round(clearance), seconds: round(seconds), ...m })
    const spare = prev
    prev = next
    next = spare ?? new Float32Array(n)
  }
  const cuts = scene.cuts
    .map(({ name, distance }) => {
      const i = frames.findIndex((f) => f.clearance >= distance)
      assert.ok(i > 10 && i < end - 10)
      const others = rows
        .slice(i - 10, i + 11)
        .filter((r) => r.i !== i)
        .map((r) => r.residual)
      const median = stats(others).p50
      return {
        name,
        distance,
        i,
        seconds: rows[i].seconds,
        lumaStep: round(Math.abs(rows[i].luma - rows[i - 1].luma)),
        chromaStep: round(Math.abs(rows[i].chroma - rows[i - 1].chroma)),
        residual: rows[i].residual,
        nearbyMedian: median,
        relative: round(rows[i].residual / median),
      }
    })
    .sort((a, b) => a.i - b.i)
  const column = (key) => rows.slice(1).map((r) => r[key])
  const delta = (key) => column(key).map((v, i) => round(Math.abs(v - rows[i][key])))
  const peak = (key) => Math.max(...column(key))
  report.modes[mode] = {
    cuts,
    residual: stats(column('residual')),
    worst: rows.find((r) => r.residual === peak('residual')),
    lumaStep: stats(delta('luma')),
    chromaStep: stats(delta('chroma')),
    start: rows[0],
    stop: rows.at(-1),
  }
  console.log(
    mode,
    'transition residual divided by +/- 10 frame median',
    cuts.map((c) => c.relative),
  )
}
const raw = gzipSync(JSON.stringify(samples))
report.samplesSha256 = hash(raw)
await writeFile(join(path, 'ascent.json.gz'), raw)
await writeFile(join(path, 'audit.json'), JSON.stringify(report, null, 2) + '\n')
