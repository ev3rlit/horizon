// Read only the original observation windows and recorded replay planes. Never bake or rank a new candidate.
import { distance } from '../dev04/observe.mjs'
import assert from 'node:assert/strict'
import { materialNormalDistribution, compareMaterial } from '@everlight/rendering/material'
import { math } from 'everlight-engine/observation/analysis'
import { decoded, source } from '../structure/score.mjs'
import { root, scratch, parent, read, plan } from '../structure/plan.mjs'
import { scratch as previous } from '../dev04/plan.mjs'
import { detail } from '../../../scripts/composable-learning/detail.mjs'
const p = plan()
const load = (run, old = false) => {
  const d = old ? parent : root
  const r = read(d + '/replay.json').passes.find((x) => x.run === run)
  return decoded(
    (old ? previous : scratch) + '/replay/' + run + '.f32',
    read(d + '/ir/' + run + '.json'),
    r.sha256,
  )
}
const round = (x) => (typeof x === 'number' ? +x.toFixed(5) : x)
function summarize(s) {
  const { heightM: h, normal: n, roughness: r, color: c, width: w, height: t, extentM: e } = s.samples
  const y = Float64Array.from(
    h,
    (_, i) => c[3 * i] * 0.2126 + c[3 * i + 1] * 0.7152 + c[3 * i + 2] * 0.0722,
  )
  const norm = materialNormalDistribution(s, 12, 16)
  assert.equal(norm.state, 'ok')
  const tilt = Float64Array.from(
    h,
    (_, i) => (Math.atan2(Math.hypot(n[i * 3], n[i * 3 + 1]), n[i * 3 + 2]) * 180) / Math.PI,
  )
  const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length
  const sd = (x) => {
    const a = mean(x)
    return Math.sqrt(mean(x.map((t) => (t - a) ** 2)))
  }
  const corr = (a, b) => {
    const x = mean(a),
      z = mean(b)
    return sd(a) && sd(b) ? mean(a.map((v, i) => (v - x) * (b[i] - z))) / sd(a) / sd(b) : null
  }
  const hf = (x) => {
    const out = math.haar({
      width: w,
      height: t,
      values: x,
      spacing: [e[0] / w, e[1] / t],
    })
    const sumsq = (x) => x.reduce((s, y) => s + y * y, 0)
    return Math.sqrt((sumsq(out.x) + sumsq(out.y) + sumsq(out.xy)) / (w * t))
  }
  return {
    pitchMM: (1000 * e[0]) / w,
    meanY: mean(y),
    sdY: sd(y),
    meanR: mean(r),
    sdR: sd(Float64Array.from(r)),
    hr: corr(h, r),
    tilt: mean(tilt),
    fineH: 1000 * hf(h),
    fineY: hf(y),
    normal: [...norm.massM2, norm.poleM2],
  }
}
const results = []
for (const row of p.runs) {
  const { id, run, parentRun } = row
  const ref = source(row, p).surface,
    b = load(parentRun, true),
    f = load(run)
  const [target, base, now] = [ref, b, f].map(summarize)
  const stats = await detail(f)
  const reference = await detail(ref)
  assert.ok(Math.abs(stats.features.roughnessSD.value - now.sdR) < 1e-7)
  assert.ok(Math.abs(reference.features.roughnessSD.value - target.sdR) < 1e-7)
  const tv = (one) => math.distributionDistance(target.normal, one.normal).tv
  const group = [target, base, now]
  const values = Object.fromEntries(
    Object.keys(target)
      .filter((k) => k !== 'normal')
      .map((k) => [k, group.map((a) => round(a[k]))]),
  )
  const d = compareMaterial(ref.samples, f.samples)
  const record = read(root + '/summary.json').summary.find((x) => x.id === id)
  const measurements = (n) => read(root + '/results/' + run + '/' + n + '.json')
  const original = read(root + '/results/' + run + '/target.json').target
  const k = row.primary
  const stage = record.attempts.map((a, i) => {
    const { proposal, evaluation } = measurements(i + 1)
    const err = (v) => distance(k, original.signals[k], v.observation.signals[k]).error
    assert.equal(err(evaluation), a.errors[k])
    return { stage: a.stage, dev: err(proposal), held: err(evaluation) }
  })
  const cross = read(root + '/crosscheck.json').rows.find((x) => x.id === id)
  assert.equal(cross.current.errors[k], stage.at(-1).held)
  const last = measurements(record.choice).evaluation.observation
  assert.ok(Math.abs(last.appearance.roughness - now.meanR) < 1e-6)
  assert.ok(Math.abs(original.appearance.roughness - target.meanR) < 1e-6)
  assert.ok(
    Math.abs(
      last.appearance.rangeM -
        (math.quantile(Float64Array.from(f.samples.heightM).sort(), 0.95) -
          math.quantile(Float64Array.from(f.samples.heightM).sort(), 0.05)),
    ) < 1e-9,
  )
  results.push({
    id,
    run,
    baseline: parentRun,
    k,
    stage,
    B: cross.B.errors[k],
    ...values,
    normalTV: [tv(base), tv(now)].map(round),
    diag: [d.diagnostics.lumaEnergyTV, d.diagnostics.normalEnergyTV].map(round),
  })
}
assert.equal(results.length, 6)
assert.ok(results.every((r) => r.sdR[1] === 0 && r.sdR[2] === 0 && r.stage.at(-1).held > r.B))
console.log(JSON.stringify(results, null, 2))
