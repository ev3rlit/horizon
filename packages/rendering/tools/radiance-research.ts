/** Fixed CPU experiment, outside product policy. Compare the same two discrete
 * angular queries. CPU times include building probes, both interval levels and
 * cache insertion. This does not time a GPU or approximate a full DDGI solver. */
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { directionalLight } from 'everlight-engine/field'
import { firstSurface, type PanelGeometry } from '@everlight/rendering/radiance'
import { dot, type Vec3 } from '../src/engine'

const strategies = ['full', 'probes', 'intervals', 'cache'] as const
type Strategy = (typeof strategies)[number]
const threshold = { relative: 0.05, energy: 0.02, dark: 0.01, requiredWins: 3 }
const panels: PanelGeometry[] = [
  [-1.24, 1.8],
  [0.19, 0.18],
  [1.24, 1.5],
].map(([x, width], i) => ({
  id: String(i),
  position: [x, 0, 4],
  direction: [0, 0, -1],
  right: [1, 0, 0],
  width,
  height: 4,
}))
const points: Vec3[] = Array.from({ length: 33 }, (_, i) => [(i - 16) / 8, 0, 0])
const front: Vec3 = [0, 0, 1]
// Deterministic equal projected-solid-angle strata for a cosine integral.
function directions(n: number): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / n),
      a = i * 2.399963229728653
    return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]
  })
}
const fine = directions(64),
  coarse = directions(16)
const weights = fine.map(() => Math.PI / fine.length)
const nearest = fine.map((d) =>
  coarse.reduce((best, q, i) => (dot(d, q) > dot(d, coarse[best]) ? i : best), 0),
)
const states = [
  { power: [2, 40, 1], shade: -0.7 },
  { power: [1, 40, 2], shade: 0.2 },
  { power: [0, 0, 0], shade: 0.2 },
  { power: [2, 40, 1], shade: 0.9 },
]
const sequence = [0, 0, 1, 1, 2, 2, 3, 3]
type Row = { diffuse: number; specular: number }
function interpolate(i: number, get: (j: number) => number) {
  const left = i - (i % 4),
    blend = (i - left) / 4
  return blend === 0 ? get(i) : get(left) * (1 - blend) + get(left + 4) * blend
}
function run(strategy: Strategy) {
  const start = performance.now()
  const cache = new Map<number, Row>()
  let version = -1,
    hits = 0,
    rays = 0
  const rows: Row[] = []
  for (const [frame, revision] of sequence.entries()) {
    const { power, shade } = states[revision]
    if (revision !== version) {
      cache.clear()
      version = revision
    }
    const blockers = [{ minimum: [shade - 0.2, -3, 1] as Vec3, maximum: [shade + 0.2, 3, 1.01] as Vec3 }]
    function incident(i: number, d: Vec3, part: 'near' | 'far' | 'both') {
      rays++
      const { hit, front, dist } = firstSurface(
        points[i],
        d,
        part === 'near' ? [] : panels,
        part === 'far' ? [] : blockers,
      )
      if (part === 'near') return dist === Infinity ? 1 : 0
      return hit && front ? power[Number(hit.id)] : 0
    }
    function integral(values: number[]) {
      const answer = directionalLight({ bins: values }, weights)
      if (!answer.ok) throw Error(answer.error.code)
      return answer.value
    }
    function diffuse(i: number) {
      return integral(fine.map((d) => incident(i, d, 'both')))
    }
    const grid = points.flatMap((_, i) => (i % 4 === 0 ? [i] : []))
    const probes = strategy === 'probes' ? grid.map(diffuse) : []
    const far =
      strategy === 'intervals' ? grid.map((i) => [...fine, front].map((d) => incident(i, d, 'far'))) : []
    function query(i: number): Row {
      if (strategy === 'probes') {
        // A scalar irradiance probe does not supply a mirror direction.
        return { diffuse: interpolate(i, (j) => probes[j / 4]), specular: incident(i, front, 'both') }
      }
      if (strategy === 'intervals') {
        const open = coarse.map((d) => incident(i, d, 'near'))
        const distant = (k: number) => interpolate(i, (j) => far[j / 4][k])
        return {
          diffuse: integral(fine.map((_, k) => open[nearest[k]] * distant(k))),
          specular: incident(i, front, 'near') * distant(fine.length),
        }
      }
      const cached = cache.get(i)
      if (cached) {
        hits++
        return cached
      }
      const row = { diffuse: diffuse(i), specular: incident(i, front, 'both') }
      if (strategy === 'cache') cache.set(i, row)
      return row
    }
    for (let i = 0; i < points.length; i++) rows.push(query(frame % 2 === 0 ? i : points.length - 1 - i))
  }
  return { rows, hits, rays, ms: performance.now() - start }
}
function score(rows: Row[], ref: Row[], key: keyof Row) {
  let total = 0,
    seen = 0,
    error = 0,
    leak = 0,
    max = 0,
    blackout = 0
  rows.forEach((row, i) => {
    const v = row[key],
      r = ref[i][key]
    assert(Number.isFinite(v) && v >= 0)
    total += r
    seen += v
    error += Math.abs(v - r)
    max = Math.max(max, r)
    if (r === 0) leak = Math.max(leak, v)
    if (sequence[Math.floor(i / points.length)] === 2) blackout = Math.max(blackout, v)
  })
  assert(total > 0)
  const relative = error / total,
    energy = Math.abs(total - seen) / total,
    dark = leak / max
  return {
    relative,
    energy,
    dark,
    blackout,
    pass:
      relative <= threshold.relative &&
      energy <= threshold.energy &&
      dark <= threshold.dark &&
      blackout === 0,
  }
}
const reference = run('full')
for (const strategy of strategies) run(strategy)
const trials = new Map<Strategy, ReturnType<typeof run>[]>()
for (let i = 0; i < 5; i++)
  for (let j = 0; j < strategies.length; j++) {
    const method = strategies[(i + j) % strategies.length]
    const values = trials.get(method) ?? []
    const result = run(method)
    if (values.length) assert.deepEqual(result.rows, values[0].rows)
    if (method === 'cache') assert.deepEqual(result.rows, reference.rows)
    values.push(result)
    trials.set(method, values)
  }
const baseline = trials.get('full')!
const results = strategies.map((strategy) => {
  const values = trials.get(strategy)!,
    ms = values.map((x) => x.ms)
  const { rows, hits, rays } = values[0]
  const diffuse = score(rows, reference.rows, 'diffuse'),
    specular = score(rows, reference.rows, 'specular')
  const wins = ms.filter((m, i) => m < baseline[i].ms).length
  return {
    strategy,
    ms,
    medianMs: [...ms].sort((a, b) => a - b)[2],
    wins,
    rays,
    hits,
    diffuse,
    specular,
    eligible: strategy !== 'full' && diffuse.pass && specular.pass && wins >= threshold.requiredWins,
  }
})
assert.equal(results[3].hits, (sequence.length / 2) * points.length)
console.log(
  JSON.stringify(
    {
      device: cpus()[0].model,
      node: process.version,
      sequence,
      queries: reference.rows.length,
      threshold,
      results,
    },
    null,
    2,
  ),
)
