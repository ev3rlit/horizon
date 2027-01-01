// Read-only reconstruction of aggregate evidence from the pinned references and frozen replay bytes.
// Compute line support a second way: first average each scan line, then difference the averages.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { root, parent, plan, read, scratch } from './plan.mjs'
import { scratch as oldScratch } from '../dev04/plan.mjs'
import { source, measure, compare, decoded } from './score.mjs'
import { audit, save } from './audit.mjs'
const old = read(join(parent, 'summary.json'))
const p = plan()
const results = audit()
let checked = 0,
  maxAbsolute = 0
const sum = (a) => a.reduce((s, v) => s + v, 0)
const avg = (a) => sum(a) / a.length
function near(x, y) {
  const error = Math.abs(x - y)
  assert.ok(error < 1e-9, JSON.stringify({ x, y, error }))
  checked++
  maxAbsolute = Math.max(maxAbsolute, error)
}
function verify(samples, structure) {
  const { width, height, heightM: values, extentM } = samples
  if (structure.state !== 'ok') return
  const scales = [0, 1].map((axis) => {
    const [n, m] = axis ? [height, width] : [width, height]
    const step = extentM[axis] / n
    const lines = Array.from({ length: n }, (_, i) =>
      Array.from({ length: m }, (_, j) => values[axis ? i * width + j : i + j * width]),
    )
    const mean = lines.map(avg)
    const diff = mean.slice(1).map((x, k) => (x - mean[k]) / step)
    const variance = avg(
      lines.slice(1).map((line, k) => avg(line.map((v, j) => ((v - lines[k][j]) / step) ** 2))),
    )
    // Independently center paired samples in two complete passes.
    for (const [i, lag] of structure.offsets.entries()) {
      const left = lines.slice(0, -lag).flat(),
        right = lines.slice(lag).flat()
      const a = avg(left),
        b = avg(right)
      const dot = sum(left.map((x, j) => (x - a) * (right[j] - b)))
      const aa = sum(left.map((x) => (x - a) ** 2)),
        bb = sum(right.map((x) => (x - b) ** 2))
      near(dot / Math.sqrt(aa * bb), structure.axes[axis].r[i])
    }
    return { variance, projected: avg(diff.map((x) => x * x)), peak: Math.max(...diff.map(Math.abs)) }
  })
  const total = sum(scales.map((s) => s.variance))
  for (const [i, x] of scales.entries()) {
    near(x.variance / total, structure.axes[i].share)
    near(x.projected / total, structure.axes[i].lines)
    near(x.peak / Math.sqrt(total), structure.axes[i].peak)
  }
}
function brief(x) {
  const s = x.structure
  return {
    support: s.axes?.map((v) => v.lines) ?? null,
    peak: s.axes?.map((v) => v.peak) ?? null,
    pitch: s.axes?.map((v) => v.pitch?.cells ?? null) ?? null,
    shift: s.shift ?? null,
    skew: s.skewness ?? null,
    span: x.span,
    step: x.appearance.rangeM,
    diameter: x.signals.size,
  }
}
const rows = []
for (const actor of p.runs) {
  const { run, id } = actor
  const ref = source(actor, p)
  const t = await measure(ref.surface)
  verify(ref.surface.samples, t.structure)
  assert.deepEqual(t, read(join(root, 'results', run, 'target.json')).target)
  const records = {}
  async function review(r, previous) {
    const dir = previous ? parent : root,
      scratchDir = previous ? oldScratch : scratch
    const doc = read(join(dir, 'ir', r.run + '.json'))
    const replay = read(join(dir, 'replay.json')).passes.find((x) => x.run === r.run)
    const obs = decoded(join(scratchDir, 'replay', r.run + '.f32'), doc, replay.sha256)
    const sample = await measure(obs)
    verify(obs.samples, sample.structure)
    const verdict = compare(t, sample, actor)
    if (previous) {
      near(verdict.errors[actor.primary], r.finalError)
      near(verdict.errors[actor.independent], r.otherFinal)
    } else {
      const receipt = read(join(root, 'results', r.run, r.choice + '.json'))
      assert.deepEqual(sample, receipt.evaluation.observation)
      assert.deepEqual(verdict.errors, r.attempts.at(-1).errors)
      assert.equal(verdict.structure.status, r.attempts.at(-1).evaluation)
    }
    const {
      structure: { status, checks },
      ...rest
    } = verdict
    return {
      run: r.run,
      decision: r.decision,
      ...brief(sample),
      ...rest,
      status,
      unmet: checks.filter((c) => c.status !== 'pass').map((c) => c.id),
    }
  }
  for (const r of old.summary.filter((x) => x.id === id)) records[r.arm] = await review(r, true)
  records.current = await review(
    results.summary.find((r) => r.run === run),
    false,
  )
  rows.push({
    id,
    primary: actor.primary,
    independent: actor.independent,
    reference: brief(t),
    ...records,
  })
}
const result = { references: rows.length, outputs: rows.length * 4, checked, maxAbsolute, rows }
save('crosscheck', result)
for (const r of rows) {
  const { primary: k, independent: i } = r
  const pair = (fn) => [r.B, r.current].map((x) => fn(x)?.toFixed(5)).join(' -> ')
  console.log(
    r.id,
    k,
    pair((x) => x.errors[k]),
    i,
    pair((x) => x.errors[i]),
    'axis',
    pair((x) => x.errors.axis),
    'gates',
    [r.A, r.B, r.C, r.current].map((x) => x.status),
  )
}
console.log({ checked, maxAbsolute })
