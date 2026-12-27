/** Keyed scalar weights and masks. @module */
import {
  domain,
  geometry,
  reject,
  sub,
  vector,
  type Correspondence,
  type Vector,
} from '../geometry/index.js'
import { field as spatialField, type VolumeField } from '../field/volume.js'
import type { Vec3 } from '../spatial/index.js'
export type FieldSamples = Readonly<{
  space: string
  revision: string
  clock: string
  at: number
  points: Readonly<Record<string, Vec3>>
}>
export type Weights = Readonly<Record<string, number>>
export type Adjacency = Readonly<Record<string, readonly string[]>>
type Keys = readonly string[]
function finite(n: number) {
  if (!Number.isFinite(n)) reject('weight.finite')
  return n
}
function range(n: number) {
  if (finite(n) < 0 || n > 1) reject('weight.range')
  return n
}
function table(keys: Keys, fn: (k: string) => number): Weights {
  return Object.fromEntries(domain(keys).map((k) => [k, finite(fn(k))]))
}
function same(keys: Keys, w: Weights) {
  if (keys.length !== Object.keys(w).length || keys.some((k) => !Object.hasOwn(w, k)))
    reject('weight.domain')
}
/** Assign one bounded value to every distinct key. */
function constant(keys: Keys, w: number) {
  range(w)
  return table(keys, () => w)
}
/** Read a scalar attribute on the exact requested domain. */
function fromAttribute(attr: Weights, keys: Keys) {
  same(keys, attr)
  return table(keys, (k) => range(attr[k]))
}
/** Score points with linear falloff to zero at a positive radius. */
function fromDistance(origin: Vector, radius: number, points: Readonly<Record<string, Vector>>) {
  if (finite(radius) <= 0) reject('weight.radius')
  return table(Object.keys(points), (k) =>
    Math.max(0, 1 - Math.hypot(...sub(vector(points[k]), vector(origin))) / radius),
  )
}
/** Read nonnegative scores from a named table of field samples. */
function fromField(field: Weights, samples: Keys): Weights
/** Sample a dimensionless field at named points on one explicit revision and clock. */
function fromField(field: VolumeField, samples: FieldSamples): Weights
function fromField(field: Weights | VolumeField, samples: Keys | FieldSamples): Weights {
  if ('points' in samples) {
    const grid = spatialField.scalar(field as VolumeField)
    if (
      grid.space !== samples.space ||
      grid.revision !== samples.revision ||
      grid.clock !== samples.clock ||
      grid.unit !== 'ratio' ||
      !Number.isFinite(samples.at)
    )
      reject('weight.field')
    return table(Object.keys(samples.points), (key) => {
      const score = spatialField.sample(grid, samples.points[key], samples.at)
      if (score < 0) reject('weight.range')
      return score
    })
  }
  return table(samples, (k) => {
    const value = (field as Weights)[k]
    if (finite(value) < 0) reject('weight.range')
    return value
  })
}
/** Split the remaining weight among free scores in each group while preserving locks. */
function normalize(groups: readonly Keys[], locks: Keys, scores: Weights): Weights {
  const keys = domain(groups.flat())
  same(keys, scores)
  const locked = new Set(domain(locks))
  if (locks.some((k) => !Object.hasOwn(scores, k))) reject('weight.domain')
  const output = new Map<string, number>()
  for (const group of groups) {
    let fixed = 0,
      free = 0
    for (const k of group) {
      if (finite(scores[k]) < 0) reject('weight.range', k)
      if (locked.has(k)) fixed += scores[k]
      else free += scores[k]
    }
    if (fixed > 1 || !Number.isFinite(free) || (fixed < 1 && free === 0)) reject('weight.sum')
    for (const k of group)
      output.set(k, locked.has(k) ? scores[k] : fixed === 1 ? 0 : ((1 - fixed) * scores[k]) / free)
  }
  return Object.fromEntries(output)
}
/** Restrict values to an explicit subinterval of the unit range. */
function clamp(lo: number, hi: number, w: Weights) {
  if (range(lo) > range(hi)) reject('weight.range')
  return table(Object.keys(w), (k) => Math.max(lo, Math.min(hi, finite(w[k]))))
}
/** Average neighboring values simultaneously while retaining pinned keys. */
function smooth(adjacency: Adjacency, passes: number, w: Weights, pins: Keys = []): Weights {
  if (!Number.isSafeInteger(passes) || passes < 0 || passes > 10000) reject('weight.passes')
  const keys = Object.keys(w),
    fixed = new Set(domain(pins))
  if (pins.some((k) => !Object.hasOwn(w, k))) reject('weight.domain')
  let prev = fromAttribute(w, keys)
  for (let i = 0; i < passes; i++)
    prev = table(keys, (k) => {
      const list = Object.hasOwn(adjacency, k) ? domain(adjacency[k]) : []
      if (fixed.has(k) || !list.length) return prev[k]
      return (prev[k] + list.reduce((s, j) => s + finite(prev[j]), 0)) / (list.length + 1)
    })
  return prev
}
/** Select keys at or above the inclusive threshold. */
function threshold(min: number, w: Weights) {
  range(min)
  return Object.keys(w).filter((k) => range(w[k]) >= min)
}
/** Zero small weights without renormalizing survivors. */
function prune(min: number, w: Weights) {
  range(min)
  return table(Object.keys(w), (k) => (range(w[k]) >= min ? w[k] : 0))
}
/** Keep the strongest entries within a count budget and report discarded mass. */
function remap(count: number, locks: Keys, w: Weights) {
  const fixed = new Set(domain(locks))
  if (
    !Number.isInteger(count) ||
    count < fixed.size ||
    count < 1 ||
    locks.some((k) => !Object.hasOwn(w, k))
  )
    reject('weight.count')
  const keys = Object.keys(w)
    .sort()
    .sort((a, b) => Number(fixed.has(b)) - Number(fixed.has(a)) || w[b] - w[a])
  const lost = keys.slice(count)
  return {
    value: table(keys.slice(0, count), (k) => range(w[k])),
    lost,
    mass: lost.reduce((s, k) => s + range(w[k]), 0),
  }
}
/** Interpolate a weight channel through point correspondences and report lost keys. */
function transfer(map: Correspondence, w: Weights) {
  const values = geometry.transfer(
    Object.fromEntries(Object.entries(w).map(([k, v]) => [k, [range(v)]])),
    map,
  )
  return { value: table(map.to.pointKeys, (k) => values[k][0]), lost: map.lost }
}
/** Build a binary mask over a known set of keys. */
function fromSelection(keys: Keys, all: Keys) {
  const selected = new Set(domain(keys))
  if (keys.some((k) => !all.includes(k))) reject('weight.domain')
  return table(all, (k) => Number(selected.has(k)))
}
/** Select a joint and its descendants, rejecting cycles and missing parents. */
function fromHierarchy(
  root: string,
  skeleton: { joints: readonly { key: string; parent: string | null }[] },
) {
  const parents = new Map(skeleton.joints.map((j) => [j.key, j.parent]))
  if (!parents.has(root)) reject('weight.domain')
  return table(
    skeleton.joints.map((j) => j.key),
    (key) => {
      const seen = new Set<string>()
      let cur: string | null = key,
        selected = false
      while (cur !== null) {
        if (seen.has(cur) || !parents.has(cur)) reject('weight.hierarchy', cur)
        seen.add(cur)
        if (cur === root) selected = true
        cur = parents.get(cur)!
      }
      return Number(selected)
    },
  )
}
/** Complement each value on an unchanged domain. */
function invert(keys: Keys, w: Weights) {
  same(keys, w)
  return table(keys, (k) => 1 - range(w[k]))
}
/** Soften mask edges with one averaging pass per radius step. */
function feather(radius: number, adjacency: Adjacency, w: Weights) {
  return smooth(adjacency, radius, w)
}
/** Combine masks on identical domains by maximum, minimum or clamped subtraction. */
function combine(op: 'max' | 'min' | 'difference', a: Weights, b: Weights) {
  const keys = Object.keys(a)
  same(keys, b)
  return table(keys, (k) => {
    const x = range(a[k]),
      y = range(b[k])
    switch (op) {
      case 'max':
        return Math.max(x, y)
      case 'min':
        return Math.min(x, y)
      case 'difference':
        return Math.max(0, x - y)
      default:
        reject('weight.op')
    }
  })
}
/** Calculate scores and bounded weights by key. */
export const weight = {
  constant,
  fromAttribute,
  fromDistance,
  fromField,
  normalize,
  clamp,
  smooth,
  threshold,
  prune,
  remap,
  transfer,
}
/** Build and combine keyed selections. */
export const mask = { fromSelection, fromHierarchy, invert, feather, combine }
