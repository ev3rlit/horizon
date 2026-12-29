import assert from 'node:assert/strict'
import {
  compareMaterial,
  materialSamples,
  restoreMaterial,
  type MaterialSampleSet,
  type MaterialTile,
} from '@everlight/rendering/material'
import { morphology, distribution, fixed } from './structure.mjs'
import { captures } from './light.mjs'

const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0) / a.length
export const colorBand = (s: MaterialSampleSet) =>
  Float32Array.from(
    s.roughness,
    (_, i) => s.color[3 * i] * 0.2126 + s.color[3 * i + 1] * 0.7152 + s.color[3 * i + 2] * 0.0722,
  )
function angles(set: MaterialSampleSet, alpha?: ArrayLike<number>) {
  const a = []
  const n = set.normal
  if (!n) return null
  for (let i = 0; i < set.roughness.length; i++)
    if (!alpha || alpha[i] > 0)
      a.push((Math.atan2(Math.hypot(n[3 * i], n[3 * i + 1]), n[3 * i + 2]) * 180) / Math.PI)
  return distribution(a)
}
export function tileValues(tile: MaterialTile, extentM: readonly [number, number]) {
  const samples = materialSamples(tile, extentM)
  const alpha = Float32Array.from(samples.roughness, (_, i) => tile.planes[0][4 * i + 3])
  const ao = Float32Array.from(samples.roughness, (_, i) => tile.planes[1][4 * i + 2])
  // The neutral procedural relief is 0.5. Read each layer stack's physical depth.
  const heightM = Float32Array.from(samples.heightM!, (h, i) => h - 0.5 * tile.planes[3][4 * i + 3])
  return { set: { ...samples, heightM }, alpha, ao }
}
export function describe(s: MaterialSampleSet, alpha?: ArrayLike<number>, ao?: ArrayLike<number>) {
  return {
    roughness: fixed(mean(s.roughness)),
    metallic: s.metallic ? fixed(mean(s.metallic)) : null,
    angleDeg: angles(s, alpha),
    heightM: s.heightM ? distribution(s.heightM, [0.05, 0.5, 0.95]) : null,
    coverage: alpha ? fixed(mean(alpha)) : null,
    ao: ao ? fixed(mean(ao)) : null,
  }
}
export function evaluate(
  ref: MaterialSampleSet,
  gen: MaterialSampleSet,
  alpha: ArrayLike<number>,
  mask?: ArrayLike<number>,
) {
  const a = { ...ref, captures: captures(ref, 'plane', mask) }
  const b = { ...gen, captures: captures(gen, 'plane', alpha) }
  const score = compareMaterial(a, b)
  if (score.status === 'invalid') throw Error(JSON.stringify(score))
  const sphere = compareMaterial(
    { ...ref, captures: captures(ref, 'sphere', mask) },
    { ...gen, captures: captures(gen, 'sphere', alpha) },
  )
  assert.notEqual(sphere.status, 'invalid')
  return {
    status: score.status,
    reasons: score.reasons,
    emss: fixed(score.emss),
    scores: score.scores.map(fixed),
    sphere: fixed(sphere.emss),
    sphereLight: [fixed(sphere.scores[0]), fixed(sphere.scores[6])],
    diagnostics: Object.fromEntries(Object.entries(score.diagnostics).map(([k, v]) => [k, fixed(v)])),
  }
}

export function observe(
  candidate: ReturnType<typeof tileValues>,
  ref: MaterialSampleSet,
  tile: MaterialTile,
  unitHeight?: Float32Array,
  mask?: ArrayLike<number>,
) {
  const shape = morphology(ref, ref.heightM ?? unitHeight ?? colorBand(ref))
  const field = ref.heightM
    ? candidate.set.heightM
    : unitHeight
      ? Float32Array.from(candidate.set.heightM, (_, i) => restoreMaterial(tile, i).relief)
      : colorBand(candidate.set)
  const morph = morphology(candidate.set, field, shape.threshold)
  return {
    shape,
    morph,
    generated: describe(candidate.set, candidate.alpha, candidate.ao),
    measurement: evaluate(ref, candidate.set, candidate.alpha, mask),
  }
}
