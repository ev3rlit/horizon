// Independent check over the already replayed Float32 outputs. No candidate generation or selection.
// Do not import production analysis, the authoring graph or the study evaluator here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { referenceFixture } from '../reference.mjs'
const root = 'docs/features/spatial-analysis/evidence-04/'
const read = (f) => JSON.parse(readFileSync(root + f, 'utf8'))
const { summary, wins } = read('summary.json')
const { lags } = read('plan.json')
const W = 128,
  N = W * W
const digest = (b) => createHash('sha256').update(b).digest('hex')
const q = (xs, p) => {
  const sorted = [...xs].sort((a, b) => a - b),
    i = (xs.length - 1) * p,
    t = i % 1
  return (1 - t) * sorted[Math.floor(i)] + t * sorted[Math.ceil(i)]
}
const ratio = (a, b) => a / b
function feature(key, h, [w, d]) {
  const dx = w / W,
    dy = d / W
  if (key === 'step') return [q(h, 0.95) - q(h, 0.05)]
  if (key === 'area') return [h.filter((x) => x >= 0).length / N]
  if (key === 'size') {
    const cut = q(h, 0.8),
      labels = Uint8Array.from(h, (x) => (x >= cut ? 1 : 0)),
      diam = []
    for (let i = 0; i < N; i++)
      if (labels[i]) {
        labels[i] = 0
        const queue = [i]
        for (let cur = 0; cur < queue.length; cur++) {
          const j = queue[cur],
            x = j % W,
            y = Math.floor(j / W)
          for (let b = Math.max(0, y - 1); b <= Math.min(W - 1, y + 1); b++)
            for (let a = Math.max(0, x - 1); a <= Math.min(W - 1, x + 1); a++) {
              const k = b * W + a
              if (labels[k]) {
                queue.push(k)
                labels[k] = 0
              }
            }
        }
        diam.push(Math.sqrt((4 * dx * dy * queue.length) / Math.PI))
      }
    return [0.1, 0.5, 0.9].map((p) => q(diam, p))
  }
  if (key === 'axis') {
    const hist = Array(12).fill(0)
    for (let y = 1; y < W - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const j = y * W + x,
          gx = (h[j + 1] - h[j - 1]) / (2 * dx),
          gy = (h[j + W] - h[j - W]) / (2 * dy)
        const k = (Math.floor((Math.atan2(gy, gx) * 12) / Math.PI) + 12) % 12
        hist[k] += Math.sqrt(gx * gx + gy * gy)
      }
    const s = hist.reduce((x, y) => x + y)
    return hist.map((x) => x / s)
  }
  assert.equal(key, 'pitch')
  return [false, true].flatMap((vertical) =>
    lags
      .map((shift) => {
        const lag = vertical ? shift * W : shift
        const active = (i) => (vertical ? i + lag < N : (i % W) + lag < W)
        let x = 0,
          y = 0,
          n = 0
        for (let i = 0; i < N; i++)
          if (active(i)) {
            n++
            x += h[i]
            y += h[i + lag]
          }
        x /= n
        y /= n
        let xx = 0,
          yy = 0,
          xy = 0
        for (let i = 0; i < N; i++)
          if (active(i)) {
            const a = h[i] - x,
              b = h[i + lag] - y
            xx += a * a
            yy += b * b
            xy += a * b
          }
        return [xy / Math.sqrt(xx * yy)]
      })
      .flat(),
  )
}
let maxAbs = 0,
  checks = 0,
  count = 0
const refs = new Map()
function close(x, y) {
  assert.ok(Number.isFinite(x) && Number.isFinite(y))
  const delta = Math.abs(x - y)
  assert.ok(delta <= 1e-9 + 1e-9 * Math.abs(y), JSON.stringify({ x, y, delta }))
  maxAbs = Math.max(maxAbs, delta)
  checks++
}
for (const r of summary) {
  const rec = read('results/' + r.run + '/' + r.choice + '.json')
  const bytes = readFileSync('artifacts/spatial-dev04/replay/' + r.run + '.f32')
  assert.equal(bytes.length, 64 * N)
  assert.equal(digest(bytes), rec.evaluation.sha256)
  const p = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const height = Float32Array.from(
    { length: N },
    (_, i) => p[8 * N + 4 * i + 3] - 0.5 * p[12 * N + 4 * i + 3],
  )
  if (!refs.has(r.id)) refs.set(r.id, referenceFixture(r.id))
  const source = refs.get(r.id)
  assert.equal(source.commit, r.revision)
  assert.deepEqual(source.set.extentM, rec.extentM)
  for (const key of [r.primary, r.independent]) {
    const a = feature(key, source.set.heightM, rec.extentM),
      b = feature(key, height, rec.extentM)
    assert.equal(a.length, rec.target.signals[key].length)
    assert.equal(b.length, rec.review.signals[key].length)
    let delta = 0
    for (let i = 0; i < a.length; i++) {
      close(a[i], rec.target.signals[key][i])
      close(b[i], rec.review.signals[key][i])
      delta += Math.abs(a[i] - b[i])
    }
    const error = ratio(delta, key === 'axis' ? 2 : a.length)
    close(error, key === r.primary ? r.finalError : r.otherFinal)
    if (key === r.primary && r.arm === 'B') {
      const before = read('results/' + r.run + '/1.json').review.signals[key]
      const e0 = before.reduce((s, v, i) => s + Math.abs(a[i] - v), 0) / (key === 'axis' ? 2 : a.length)
      close(e0, r.initialError)
      const pass = e0 > 0 && error <= 0.95 * e0 && e0 - error > 1e-6 + e0 * 1e-5 + (1e-6 + error * 1e-5)
      assert.equal(pass, r.improved)
      if (pass) count++
    }
  }
}
assert.equal(count, wins)
console.log(
  JSON.stringify({
    references: refs.size,
    selections: summary.length,
    checks,
    maxAbs,
    passesInB: count,
  }),
)
