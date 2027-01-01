import * as math from '../math/index.js'
import type { Region, Lease, XY } from './source.js'
import { reject } from './source.js'
import { tiles, volume } from './windows.js'
import type { Feature, Trace } from './execute.js'

type Population = ReturnType<typeof math.moments>
/** Translate the centered third and fourth powers to the merged mean. */
function merge(a: Population, b: Population): Population {
  if (!a.count) return b
  if (!b.count) return a
  const sum = math.mergePairs(a, b)
  const variance = sum.xx / sum.mass,
    sd = Math.sqrt(variance)
  function translate(s: Population) {
    const delta = s.meanX - sum.meanX
    const third = (s.skewness ?? 0) * s.mass * s.standardDeviation! ** 3
    const fourth = (s.kurtosis ?? 0) * s.mass * s.standardDeviation! ** 4
    return [
      third + 3 * delta * s.xx + s.mass * delta ** 3,
      fourth + 4 * delta * third + 6 * delta * delta * s.xx + s.mass * delta ** 4,
    ]
  }
  const left = translate(a),
    right = translate(b)
  return {
    ...sum,
    mean: sum.meanX,
    variance,
    standardDeviation: sd,
    skewness: sd ? (left[0] + right[0]) / sum.mass / sd ** 3 : null,
    kurtosis: sd ? (left[1] + right[1]) / sum.mass / sd ** 4 : null,
  }
}
/** A bounded reduction. Only one borrowed block and logarithmically many partials are live. */
export function partition(
  lease: Lease,
  base: Pick<Feature, 'role' | 'region' | 'unit'>,
  tile: XY,
  edges: readonly number[] | undefined,
  measure: number,
  partial: boolean,
  budget: number,
  stats: Trace,
  check: () => void,
): Feature {
  const chunks = tiles(base.region, tile)
  const reserve = (128 + (edges?.length ?? 0) * 8) * (2 + Math.ceil(Math.log2(chunks.length)))
  type Part = { population: Population; hist?: math.Histogram }
  const combine = (x: Part, y: Part): Part => ({
    population: merge(x.population, y.population),
    hist: x.hist && y.hist ? math.mergeHistogram(x.hist, y.hist) : undefined,
  })
  const tree: (Part | undefined)[] = []
  let pending = 0,
    unknown = 0,
    excluded = 0
  for (const box of chunks) {
    check()
    const count = volume(box)
    if (reserve + count * 26 > budget) reject('budget', 'tile')
    const { values, validity, weights } = lease.read(box)
    stats.reads++
    stats.cells += count
    stats.bytes += values.byteLength + validity.byteLength + (weights?.byteLength ?? 0)
    const mask = new Uint8Array(count)
    for (let i = 0; i < count; i++) {
      switch (validity[i]) {
        case 0:
          excluded++
          break
        case 1:
          mask[i] = 1
          break
        case 2:
          unknown++
          break
        case 3:
          pending++
          break
      }
    }
    const [[x, y], [u, v]] = box as Region
    const g = {
      width: u - x,
      height: v - y,
      mask,
      values,
      weight: weights ?? new Float64Array(count).fill(measure),
    }
    let item: Part = { population: math.moments(g), hist: edges ? math.histogram(g, edges) : undefined }
    let level = 0
    while (tree[level]) {
      item = combine(tree[level]!, item)
      tree[level++] = undefined
    }
    tree[level] = item
  }
  const data = tree
    .reverse()
    .filter((v): v is Part => !!v)
    .reduce(combine)
  const { count: n, mass, mean, variance, standardDeviation, skewness, kurtosis } = data.population
  const info = { ...base, n, mass, excluded, missing: pending + unknown }
  if (pending || (unknown && !partial))
    return { ...info, state: 'need', reason: pending ? 'pending' : 'unknown' }
  if (!n) return { ...info, state: 'undefined', reason: 'empty' }
  const result = unknown
    ? { ...info, state: 'partial' as const, reason: 'unknown' }
    : { ...info, state: 'ok' as const }
  if (data.hist) {
    const { mass, edges, below, above } = data.hist
    return { ...result, distribution: mass, details: { edges, below, above } }
  }
  return { ...result, value: mean!, details: { variance, standardDeviation, skewness, kurtosis } }
}
