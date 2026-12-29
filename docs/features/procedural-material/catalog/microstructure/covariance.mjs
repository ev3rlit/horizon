// A linear combination of heights has a quadratic variance. Precompute
// this small matrix from the aligned 128 response and unchanged finish so
// we can fit the relationship without baking any more surfaces.
import assert from 'node:assert/strict'
import { rows } from '../audit.mjs'
import { readCandidate, readReference } from '../improvement/reference.mjs'
import { index, summary, original, spectra, feedbackOf } from './prior.mjs'
import { join } from 'node:path'
import { read } from '../improvement/reference.mjs'
import { spatialFit, joinQuadrants } from './shape.mjs'
const sources = index(rows, 'asset_id')
const centered = (v) => {
  const mean = v.reduce((s, x) => s + x, 0) / v.length
  return Float64Array.from(v, (x) => x - mean)
}
const dot = (a, b) => {
  let s = 0
  assert.equal(a.length, b.length)
  for (let j = 0; j < a.length; j++) s += a[j] * b[j]
  return s
}

export function correlationModel(finish, axes) {
  const x = centered(finish),
    v = axes.map(centered)
  const xx = dot(x, x),
    xy = v.map((column) => dot(x, column))
  const matrix = v.map((column) => v.map((other) => dot(column, other)))
  return (weights) => {
    const yy = dot(
      weights,
      matrix.map((row) => dot(row, weights)),
    )
    if (xx <= 1e-24 || yy <= 1e-24) return null
    return Math.max(-1, Math.min(1, dot(weights, xy) / Math.sqrt(xx * yy)))
  }
}

export function physicalFit(previous, work, info, params, data) {
  const { id, positions, large, small, lanes, target } = info
  const reference = readReference(previous, sources.get(id)).set
  const base = original.get(id).samples[1]
  const prior = summary.get(id)
  const errors = [base.diagnostics.lumaEnergyTV, base.diagnostics.normalEnergyTV]
  const signal = spectra.get(id)
  const power = (a) => a.reduce((s, x) => s + x, 0)
  const amplitude = ['luma', 'normal'].map((k) => {
    if (!signal.source[k] || !power(signal.source[k])) return 1
    const before = Math.sqrt(power(signal.samples[1][k]) / power(signal.source[k]))
    return Math.max(0.29, Math.abs(before - 1) + 0.075)
  })
  const registered = !!params.registration
  const { tile, meta } = readCandidate(
    registered ? work : previous,
    registered ? 's7/coarse' : prior.stage,
    id,
  )
  if (!registered) assert.equal(meta.sha256, prior.raw)
  const n = positions.length * small ** 2
  const offset = positions.length * large ** 2 * lanes + 13
  const finish = new Float64Array(n)
  const light = new Float64Array(n)
  const targetLight = Float64Array.from(
    reference.roughness,
    (_, i) =>
      0.2126 * reference.color[3 * i] +
      0.7152 * reference.color[3 * i + 1] +
      0.0722 * reference.color[3 * i + 2],
  ).sort()
  const tone = {
    light,
    quantiles: Array.from(
      { length: 19 },
      (_, j) => targetLight[Math.floor(((j + 1) * targetLight.length) / 20)],
    ),
  }
  let cursor = 0
  for (const [x, y] of info.quadrants ?? positions) {
    const origin = (t) => Math.max(0, Math.min(128 - small, 4 * Math.round((128 * t - small / 2) / 4)))
    const x0 = origin(x),
      y0 = origin(y)
    for (let j = 0; j < small; j++)
      for (let i = 0; i < small; i++) {
        const p = 4 * ((y0 + j) * 128 + x0 + i)
        const rgb = tile.planes[0]
        light[cursor] = 0.2126 * rgb[p] + 0.7152 * rgb[p + 1] + 0.0722 * rgb[p + 2]
        finish[cursor++] = tile.planes[1][p] ** 0.25
      }
  }
  assert.equal(cursor, n)
  const baseFit = { errors, tone, amplitude }
  if (!reference.heightM || !target[0].heightM || !target[0].bands.normal) return baseFit
  const desired = correlationModel(reference.roughness, [reference.heightM])([1])
  const contributions = [0, 1, 2, 3].map((k) =>
    Float64Array.from({ length: n }, (_, i) => data[offset + i * lanes + k]),
  )
  if (info.quadrants) {
    const record = read(join(work, 'n6/large', id + '.json'))
    const anchor = feedbackOf(record)
    assert.deepEqual([anchor.serial, anchor.key, record.transfer], [info.serial, info.key, 'checked'])
    baseFit.anchor = anchor
    baseFit.spatial = spatialFit(
      contributions.map((v) => joinQuadrants(v, small)),
      reference,
    )
  }
  if (desired == null) return baseFit
  const observed = correlationModel(finish, contributions)
  const connection = (weights) => {
    const result = observed(weights)
    return result === null ? 1 : Math.abs(desired - result)
  }
  return {
    ...baseFit,
    connection,
    initial: prior.measurement.diagnostics.heightCorrelation,
  }
}
