// node runtime.mjs <capture directory> > runtime.json
import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { join } from 'node:path'
const sha = (data) => createHash('sha256').update(data).digest('hex')
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(p * a.length)]
const summary = {}
const root = process.argv[2]
for (const shot of ['structure', 'desert']) {
  const size = shot === 'structure' ? '160x240' : '344x144'
  const dir = join(root, 'webgpu.' + shot + '.' + size + '.runtime')
  const batches = readdirSync(root)
    .filter((f) => f.startsWith('webgpu.' + shot + '.runtime.') && f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(root, f))))
    .sort((a, b) => a.options.start - b.options.start)
  for (const b of batches) {
    assert.equal(b.options.spp, 1)
    assert.equal(b.options.start, b.results[0].frame)
    assert.equal(b.nextFrame ?? 288, b.options.start + b.results.length)
  }
  const frames = batches.flatMap((b) => b.results)
  const [w, h] = size.split('x').map(Number)
  assert.equal(frames.length, 288)
  assert.equal(new Set(batches.map((b) => b.bundle)).size, 1)
  assert(
    batches.every(
      (b) =>
        b.errors.length === 0 &&
        !b.failure &&
        b.adapter === batches[0].adapter &&
        b.options.api === 'webgpu',
    ),
  )
  assert.equal(new Set(frames.map((f) => f.viewKey)).size, 288)
  assert.equal(new Set(frames.map((f) => f.sourceKey)).size, 1)
  assert.equal(new Set(frames.map((f) => f.rgb)).size, 288)
  assert.equal(new Set(frames.map((f) => f.raw)).size, 288)
  let diff = 0
  for (const [n, f] of frames.entries()) {
    assert.equal(f.frame, n)
    assert.equal(f.time, n / 24)
    assert.equal(f.paths, w * h)
    assert.equal(f.spp, 1)
    assert.equal(f.width, w)
    assert.equal(f.height, h)
    assert.equal(f.api, 'webgpu')
    assert.equal(f.shot, shot)
    assert.deepEqual(f.reconstruction, { iterations: 3, frames: 8, stable: true })
    assert(f.stats.submissions >= 2 && f.stats.triangles > 0 && f.hit > 0)
    if (n) assert(f.stats.accepted > 0)
    const file = join(dir, String(n).padStart(4, '0'))
    const raw = readFileSync(file + '.raw'),
      rgb = readFileSync(file + '.rgb')
    assert.equal(raw.length, w * h * 3)
    assert.equal(rgb.length, w * h * 3)
    assert.equal(sha(raw), f.raw)
    assert.equal(sha(rgb), f.rgb)
    assert.notEqual(f.raw, f.rgb)
    for (let i = 0; i < raw.length; i++) diff += Math.abs(raw[i] - rgb[i])
  }
  const warm = frames.slice(1),
    elapsed = warm.map((f) => f.elapsed),
    total = warm.map((f) => f.stats.totalMs)
  summary[shot] = {
    size,
    adapter: batches[0].adapter,
    chrome: batches[0].chrome,
    look: frames[0].look,
    bundle: batches[0].bundle,
    frames: frames.length,
    batchStarts: batches.map((b) => b.options.start),
    warnings: batches.flatMap((b) => b.warnings),
    spp: 1,
    reconstruction: frames[0].reconstruction,
    stages: frames[0].stages,
    paths: frames.reduce((s, f) => s + f.paths, 0),
    rawRestoredMeanAbsoluteDifference: diff / (w * h * 3 * frames.length),
    firstMs: frames[0].elapsed,
    medianMs: q(elapsed, 0.5),
    p95Ms: q(elapsed, 0.95),
    throughput: (1000 * elapsed.length) / elapsed.reduce((s, v) => s + v, 0),
    runMedianMs: q(total, 0.5),
    medianAccepted: q(
      warm.map((f) => f.stats.accepted),
      0.5,
    ),
    medianHistory: q(
      warm.map((f) => f.stats.historyLength),
      0.5,
    ),
    sequenceHash: sha(frames.map((f) => f.rgb).join('')),
  }
  const ui = JSON.parse(
    readFileSync(join(root, 'inspect-scan-webgpu-' + (shot === 'structure' ? 1 : 2) + '-runtime.json')),
  )
  assert.deepEqual(ui.errors, [])
  assert.equal(ui.device, summary[shot].adapter)
  assert(!ui.failure && ui.stamps.length === 25 && ui.steps.raw.film === ui.steps.restore.film)
  assert.equal(ui.steps.paused.film, ui.steps.raw.film)
  assert.notEqual(ui.steps.resumed.rendered, ui.steps.restore.rendered)
  const index = new Map(frames.map((f) => [f.viewKey, f.frame]))
  const matched = ui.stamps.map((s) => index.get(s.rendered)).filter((n) => n !== undefined)
  assert(matched.length >= 24)
  assert(matched.every((n, i) => i === 0 || n === matched[i - 1] + 1))
  summary[shot].display = {
    fps: ui.fps,
    intervalsMs: ui.stamps.slice(1).map((s, i) => +(s.at - ui.stamps[i].at).toFixed(2)),
    matchingFrames: [matched[0], matched.at(-1)],
    pausedFilm: ui.steps.paused.film,
    resumedFrame: index.get(ui.steps.resumed.rendered),
  }
}
assert.equal(summary.structure.bundle, summary.desert.bundle)
console.log(JSON.stringify(summary, null, 2))
