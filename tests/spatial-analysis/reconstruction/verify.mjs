import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import {
  dir,
  temp,
  save,
  events,
  validate,
  read,
  sha,
  file,
  root,
  p,
  context,
  stats,
} from './common.mjs'
import { decoded } from '../structure/score.mjs'
import { observe, distance, gate } from '../dev04/observe.mjs'
import { checkStructure } from '../../../scripts/composable-learning/structure.mjs'
import { captures } from '../reference.mjs'
const cfg = validate(),
  history = events()
const choices = read(dir + '/selection.json')
const last = history.at(-1)
assert.equal(last.event, 'freeze')
assert.equal(last.sha, sha(dir + '/selection.json'))
const receipts = read(dir + '/replay.json').replay
let maxDelta = 0
const near = (x, y) => {
  maxDelta = Math.max(maxDelta, Math.abs(x - y))
  assert.ok(Math.abs(x - y) < 1e-8, JSON.stringify([x, y]))
}
const avg = (a) => a.reduce((n, x) => n + x, 0) / a.length
const sd = (a) => {
  const m = avg(a)
  return Math.sqrt(avg(a.map((x) => (x - m) ** 2)))
}
const y = (rgb) =>
  Array.from(
    { length: rgb.length / 3 },
    (_, i) => rgb[3 * i] * 0.2126 + rgb[3 * i + 1] * 0.7152 + rgb[3 * i + 2] * 0.0722,
  )
// Independent blocked sums, no Haar coefficients or descriptors.
function bands(a) {
  const block = (k) => {
    const result = new Array(a.length).fill(0)
    for (let i = 0; i < a.length; i++)
      result[(i % 128) - (i % k) + 128 * Math.floor(i / 128 / k) * k] += a[i] / (k * k)
    return a.map((_, i) => result[(i % 128) - (i % k) + 128 * Math.floor(i / 128 / k) * k])
  }
  const b = block(2),
    c = block(8)
  return [sd(a.map((x, i) => x - b[i])), sd(b.map((x, i) => x - c[i])), sd(c)]
}
function independent(samples, refSD) {
  // Linear luma is a float32 channel at the material import boundary.
  const h = Array.from(samples.heightM),
    l = y(samples.color).map(Math.fround),
    r = Array.from(samples.roughness),
    n = samples.normal
  const t = r.map((_, i) => Math.atan2(Math.hypot(n[3 * i], n[3 * i + 1]), n[3 * i + 2]))
  const rm = avg(r),
    rs = sd(r)
  const relations = [h, l, t].map((a) => {
    const m = avg(a)
    return avg(a.map((v, i) => (v - m) * (r[i] - rm))) / sd(a) / (refSD ?? rs)
  })
  return { signals: [h, l, r].map(bands), rs, relations }
}
const rel = (target, current) => avg(target.map((v, i) => Math.abs(v - current[i]))) / avg(target)
function lights(samples) {
  const views = captures(samples)
  return ['diffuse', 'directional', 'hdri'].map((key) => {
    const l = y(views[key])
    return [avg(l), ...bands(l)]
  })
}
const counts = { runs: 0, candidates: 0, independent: 0 }
const results = []
for (const [i, r] of p.runs.entries()) {
  const { id } = r,
    c = choices[i],
    ctx = context(i)
  assert.equal(c.id, id)
  assert.equal(c.sha256, sha(file(i, c.seq)))
  const steps = history.filter((e) => e.id === id)
  assert.equal(steps[0].event, 'start')
  assert.equal(steps.length % 2, 1)
  assert.ok((steps.length - 1) / 2 <= cfg.perMaterial)
  for (let n = 1; n < steps.length; n += 2) {
    const seq = (n + 1) / 2
    assert.equal(steps[n].event, 'reserve')
    assert.equal(steps[n].seq, seq)
    assert.equal(steps[n + 1].event, 'observed')
    assert.equal(steps[n + 1].seq, seq)
    assert.equal(steps[n + 1].sha, sha(file(i, seq)))
    assert.deepEqual(steps[n].spec, read(file(i, seq)).spec)
    counts.candidates++
  }
  counts.runs++
  const target = read(root + '/results/' + r.run + '/target.json').target
  const ref = independent(ctx.surface.samples),
    light = lights(ctx.surface.samples)
  for (const seed of [cfg.comparison, ...cfg.unseen]) {
    const data = read(dir + '/' + id + '-' + seed + '.json')
    assert.equal(data.seq, c.seq)
    assert.equal(data.revision, r.revision)
    const { B, S, new: a } = data
    const lighting = {}
    for (const key of ['B', 'S', 'new']) {
      const d = data[key]
      assert.equal(d.seed, seed)
      assert.deepEqual(checkStructure(target.structure, d.observed), d.structure)
      const x = stats(d.rows)
      for (const k of Object.keys(x)) assert.deepEqual(x[k], d[k])
      near(d.primary, d.rows.find((t) => t.id === r.primary).distance)
      if (seed !== cfg.comparison) continue
      if (key === 'new') {
        const receipt = receipts.find((h) => h.id === id)
        assert.equal(receipt.planes, d.sha256)
        assert.equal(receipt.document, data.document)
      }
      const doc = {
        bundle: { digest: d.digest },
        render: { width: 128, height: 128, extentM: ctx.extentM },
      }
      const s = decoded(temp + '/' + id + '-' + key + '.f32', doc, d.sha256)
      const other = await observe(s, [r.primary, r.independent])
      for (const [k, v] of [
        [r.primary, d.primary],
        [r.independent, d.secondary],
      ])
        near(distance(k, target.signals[k], other.signals[k]).error, v)
      const cross = independent(s.samples, ref.rs)
      near(d.bands, avg(ref.signals.map((x, j) => rel(x, cross.signals[j]))))
      near(d.relations, avg(ref.relations.map((x, j) => Math.abs(x - cross.relations[j]))))
      lighting[key] = lights(s.samples).map((x, j) => rel(light[j], x))
      counts.independent++
    }
    const retained = a.primary <= B.primary + 1e-9
    const gain = gate(B.primary, a.primary)
    const joint =
      a.structure.status === 'pass' &&
      retained &&
      a.bands < B.bands &&
      a.relations < B.relations &&
      a.complete
    const fractions = Object.fromEntries(
      ['primary', 'bands', 'relations'].map((k) => [k, 1 - a[k] / B[k]]),
    )
    const triple = (k) => [B[k], S[k], a[k]]
    results.push({
      id,
      seed,
      metric: r.primary,
      primary: triple('primary'),
      secondary: triple('secondary'),
      texture: triple('texture'),
      bands: triple('bands'),
      relations: triple('relations'),
      structure: [B, S, a].map((d) => d.structure.status),
      fractions,
      retained,
      improved: gain.improved,
      joint,
      lighting,
    })
  }
}
assert.equal(counts.candidates, last.total)
counts.maxDelta = maxDelta
const all = results
const summary = {
  plan: sha(dir + '/plan.json'),
  ledger: sha(dir + '/ledger.jsonl'),
  ...counts,
  remaining: cfg.opening.map((x, i) => x - [counts.runs, counts.candidates][i]),
  passed: all.filter((d) => d.joint).length,
  improved: all.filter((d) => d.improved).length,
  results,
}
if (process.argv.includes('--record') && !existsSync(dir + '/summary.json'))
  save(dir + '/summary.json', summary)
assert.deepEqual(read(dir + '/summary.json'), summary)
console.log(counts, 'joint', summary.passed, 'improved', summary.improved)
for (const r of results.filter((r) => r.seed === 101))
  console.log(r.id, ...Object.values(r.lighting).map((a) => a.map((z) => +z.toFixed(3))))
