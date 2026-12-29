// One linear regression per paired distribution. Strip the high/low correlation from
// the generated roughness, then put back the source correlation on the same contour.
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { lines, readCandidate, readReference, read } from './reference.mjs'
import { rows } from '../audit.mjs'
import { fixed } from './structure.mjs'
const [root, mode = 'derive'] = process.argv.slice(2)
function stats(x, y) {
  const n = x.length
  let a = 0,
    b = 0,
    xx = 0,
    xy = 0,
    yy = 0
  for (let i = 0; i < n; i++) {
    const p = x[i] - a,
      q = y[i] - b
    a += p / (i + 1)
    b += q / (i + 1)
    xx += p * (x[i] - a)
    xy += p * (y[i] - b)
    yy += q * (y[i] - b)
  }
  if (!(xx > 1e-12 && yy > 1e-12)) return null
  return { x: a, y: b, dx: Math.sqrt(xx / n), dy: Math.sqrt(yy / n), r: xy / Math.sqrt(xx * yy) }
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
function solve(source, generated, small) {
  if (!source || !generated || !small) return null
  const residual = (r) => Math.sqrt(Math.max(0.01, 1 - r * r))
  const scale = clamp((source.dx * residual(source.r)) / (generated.dx * residual(generated.r)), 0.18, 4)
  const slope = clamp(
    (source.dx * source.r - scale * generated.dx * generated.r) / generated.dy,
    -64,
    64,
  )
  const bias = small.x * (1 - scale) - small.y * slope
  return { scale: fixed(scale), slope: fixed(slope), bias: fixed(bias) }
}
function dry(tile) {
  const [, r, h, d] = tile.planes
  const x = [],
    y = []
  for (let k = 0; k < r.length; k += 4)
    if (tile.planes[0][k + 3] > 0) {
      x.push(r[k] ** 0.25)
      y.push(d[k + 3] > 0 ? h[k + 3] / d[k + 3] : 0.5)
    }
  return stats(x, y)
}
const reports = []
if (mode === 'derive') {
  for (const row of rows) {
    const id = row.asset_id,
      c = read(join(root, 'score', 'C1', id + '.json'))
    if (!c.measurement.reasons.includes('roughness.below80')) continue
    const { tile, small } = readCandidate(root, 'C1', id)
    const { set } = readReference(root, row)
    const response = solve(stats(set.roughness, set.heightM), dry(tile), dry(small))
    if (response) reports.push({ id, response })
  }
} else if (mode === 'decide') {
  for (const { id, response } of lines('./response.jsonl')) {
    const c = read(join(root, 'score', 'C1', id + '.json')).measurement
    const d = read(join(root, 'score', 'D', id + '.json')).measurement
    assert.ok(c.emss && d.emss)
    // A better mean must not conceal the loss of an already passing component.
    const adopted =
      d.scores[5] > c.scores[5] && d.emss >= c.emss && !d.reasons.some((r) => !c.reasons.includes(r))
    reports.push({ id, response, adopted, emss: d.emss, roughness: d.scores[5] })
  }
} else throw Error(mode)
console.log({ mode, measured: reports.length, adopted: reports.filter((x) => x.adopted).length })
writeFileSync(
  new URL('response.jsonl', import.meta.url),
  reports.map((x) => JSON.stringify(x) + '\n').join(''),
)
