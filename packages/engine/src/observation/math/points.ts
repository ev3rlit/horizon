import { validate, weightAt, type Grid, type Point2 } from './grid.js'
import { entropy } from './distribution.js'
import { pairs } from './moments.js'

/** Finite planar census. Report uncorrected pair counts over the declared study area. */
export type Site = {
  id: string
  position: Point2
  value?: number
  group?: string
  radius?: number
  age?: number
  size?: number
}
const distance = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1])
function overlap(a: number, b: number, d: number) {
  if (d >= a + b) return 0
  if (d <= Math.abs(a - b)) return Math.PI * Math.min(a, b) ** 2
  const segment = (r: number, s: number) => {
    const angle = Math.acos(Math.min(1, Math.max(-1, (r * r + d * d - s * s) / (2 * r * d))))
    return r * r * (angle - Math.sin(angle) * Math.cos(angle))
  }
  return segment(a, b) + segment(b, a)
}
export function neighbors(input: readonly Site[], area: number, radius: number, inner = 0) {
  const sites = [...input].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    n = sites.length
  if (![area, radius, inner].every(Number.isFinite) || area <= 0 || inner < 0 || radius <= inner)
    throw RangeError('sites.range')
  for (let i = 0; i < n; i++) {
    const s = sites[i]
    if (
      !s.id ||
      s.id === sites[i - 1]?.id ||
      s.position.length !== 2 ||
      !s.position.every(Number.isFinite) ||
      [s.age, s.size, s.radius].some((v) => v !== undefined && (!Number.isFinite(v) || v < 0)) ||
      (s.value !== undefined && !Number.isFinite(s.value))
    )
      throw RangeError('sites.input')
  }
  const byId = sites.map(() => [] as { id: string; distance: number }[])
  const parent = Array.from({ length: n }, (_, i) => i)
  function root(i: number): number {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const samples = sites.map((s) => s.value)
  const complete = n > 0 && samples.every((v) => v !== undefined)
  const mean = complete ? samples.reduce<number>((s, v) => s + v!, 0) / n : 0
  const variance = complete ? samples.reduce<number>((s, v) => s + (v! - mean) ** 2, 0) / n : 0
  const contacts: { a: string; b: string; distance: number; overlap: number | null }[] = []
  let products = 0,
    shell = 0
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = sites[i],
        b = sites[j],
        d = distance(a.position, b.position)
      byId[i].push({ id: b.id, distance: d })
      byId[j].push({ id: a.id, distance: d })
      if (d > radius) continue
      if (d > inner || inner === 0) shell++
      contacts.push({
        a: a.id,
        b: b.id,
        distance: d,
        overlap:
          a.radius !== undefined && b.radius !== undefined ? overlap(a.radius, b.radius, d) : null,
      })
      if (complete) products += (a.value! - mean) * (b.value! - mean)
      const p = root(i),
        q = root(j)
      parent[Math.max(p, q)] = Math.min(p, q)
    }
  const groups = new Map<string, number>(),
    cluster = new Map<string, number>()
  const rows = sites.map((s, i) => {
    if (s.group !== undefined) groups.set(s.group, (groups.get(s.group) ?? 0) + 1)
    const id = sites[root(i)].id
    cluster.set(id, (cluster.get(id) ?? 0) + 1)
    const ordered = byId[i].sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : 1))
    const within = ordered.filter((x) => x.distance <= radius)
    return {
      id: s.id,
      nearest: ordered[0] ?? null,
      ordered,
      within,
      cluster: id,
      localDensity: within.length / (Math.PI * radius ** 2),
    }
  })
  const counts = Object.fromEntries(groups),
    clusters = Object.fromEntries(cluster)
  const k = n > 1 ? (2 * area) / (n * (n - 1)) : null
  return {
    rows,
    contacts,
    density: n / area,
    counts,
    clusters,
    diversity: sites.every((s) => s.group !== undefined) ? entropy([...groups.values()]) : null,
    size: sites.map((s) => s.size ?? null),
    age: sites.map((s) => s.age ?? null),
    neighborCounts: rows.map((r) => r.within.length),
    moransI: variance && contacts.length ? products / contacts.length / variance : null,
    ripleyK: k === null ? null : k * contacts.length,
    pairCorrelation: k === null ? null : (k * shell) / (Math.PI * (radius ** 2 - inner ** 2)),
    boundary: 'uncorrected' as const,
  }
}
export function nearestK(row: ReturnType<typeof neighbors>['rows'][number], k: number) {
  if (!Number.isSafeInteger(k) || k < 1) throw RangeError('neighbors.k')
  return row.ordered.slice(0, k)
}
export function diskDensity(sites: readonly Site[], center: Point2, radius: number) {
  if (!(radius > 0 && Number.isFinite(radius)) || !center.every(Number.isFinite))
    throw RangeError('disk.input')
  return sites.filter((s) => distance(center, s.position) <= radius).length / (Math.PI * radius ** 2)
}
/** The union of projected samples is counted once, even for coincident footprints. */
export function coverage(g: Grid, masks: readonly ArrayLike<number>[], environment?: Grid) {
  const n = validate(g),
    values = new Uint8Array(n)
  for (const mask of masks) {
    if (mask.length !== n) throw RangeError('coverage.shape')
    for (let i = 0; i < n; i++) {
      if (mask[i] !== 0 && mask[i] !== 1) throw RangeError('coverage.binary')
      if (mask[i]) values[i] = 1
    }
  }
  let total = 0,
    covered = 0
  for (let i = 0; i < n; i++) {
    const w = weightAt(g, i)
    total += w
    covered += values[i] * w
  }
  return {
    covered,
    total,
    ratio: total ? covered / total : null,
    environment: environment ? pairs({ ...g, values }, environment).correlation : null,
  }
}
