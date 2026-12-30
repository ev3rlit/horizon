import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import { geometry, sub, add, mul, dot, type Geometry, type Vector } from 'everlight-engine/geometry'
import { attempt, type Result } from 'everlight-engine/result'
import { fail, take, vec, type Row } from './field.js'

const influence = z.number().min(0).max(1)
const weights = z.strictObject({ carry: influence, wall: influence })
const centers = z.array(vec).nonempty()
const names = z.array(z.string().min(1))
const membership = z.strictObject({
  part: z.string().min(1),
  role: z.string().min(1),
  site: z.string().min(1),
  points: names,
  faces: names.optional(),
  corners: names.optional(),
})
const selector = z.strictObject({
  part: z.string().optional(),
  role: z.string().optional(),
  site: z.string().optional(),
  mask: z.record(z.string(), influence).optional(),
})
const shape = z.strictObject({
  address: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('stations'), centers, radius: z.number().positive() }),
    z.strictObject({
      kind: z.literal('keys'),
      byPoint: z.record(z.string(), z.int().nonnegative()),
      centers,
    }),
    z.strictObject({ kind: z.literal('axis'), start: vec, end: vec }),
  ]),
  fields: z.array(weights).optional(),
  select: z.union([names, selector]).optional(),
  contract: z.literal('section@1').optional(),
})
type Resolved = z.input<typeof shape>
type Columns = { carry: operation.Document; wall: operation.Document }
export type Layout = Omit<Resolved, 'fields'> & { fields?: Resolved['fields'] | Columns }
type Entry = { key: string; station: number; selected: boolean; weight: number; memberships: number[] }
type Group = z.infer<typeof membership>
export type SiteMap = Readonly<{
  source: Geometry
  layout: Resolved
  groups: Group[]
  rows: readonly Entry[]
  current?: readonly Vector[]
}>
export type SiteSource = Geometry | { surface: Geometry; groups: readonly Group[] }

// Constant columns are a shorthand for the same table. Formulas run once per station, never per vertex.
function resolveLayout(layout: Layout) {
  const columns = layout.fields
  if (!columns || Array.isArray(columns)) return shape.parse(layout)
  const input = shape.parse({ ...layout, fields: undefined })
  const { address } = input
  const count = address.kind === 'axis' ? 2 : address.centers.length
  const schema = { k: z.number().int(), t: z.number() }
  const plans = [columns.carry, columns.wall].map((doc) =>
    take(operation.compile(doc, { inputs: schema })),
  )
  const fields = Array.from({ length: count }, (_, k) => {
    const inputs = { k, t: k / Math.max(1, count - 1) }
    const [carry, wall] = plans.map((plan) => take(operation.execute(plan, { inputs })))
    return weights.parse({ carry, wall })
  })
  return { ...input, fields }
}

function memberships(source: Geometry, groups: Group[]) {
  const points = new Map(source.pointKeys.map((k) => [k, [] as number[]]))
  const faces = new Set(source.faceKeys),
    corners = new Set(source.cornerKeys)
  for (const [i, group] of groups.entries()) {
    for (const [field, known] of [
      ['points', points],
      ['faces', faces],
      ['corners', corners],
    ] as const) {
      const keys = group[field] ?? []
      if (keys.length !== new Set(keys).size || keys.some((k) => !known.has(k)))
        fail('morph.correspondence', ['groups', i, field])
    }
    for (const point of group.points) points.get(point)!.push(i)
  }
  return points
}
const xyz = (v: Vector): [number, number, number] => [v[0], v[1], v[2]]
const prepared = new WeakSet<object>()
const snapshot = new WeakSet<object>()
export function immutable<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj)
    for (const child of Object.values(obj)) immutable(child)
    if ('rows' in obj && 'source' in obj && 'layout' in obj) snapshot.add(obj)
  }
  return obj
}
function validate(source: Geometry) {
  geometry.sameSource(source, geometry.create(source))
  if (source.winding.length !== source.faceKeys.length || source.winding.some((w) => Math.abs(w) !== 1))
    fail('morph.correspondence')
}
/**
 * Bind points to sections by stable keys before the surface moves.
 * @param model - The original geometry, optionally with named part, role and site memberships.
 * @param layout - Use a nonzero axis, a unique station within the radius or an explicit index per selected key. Weights are in [0, 1].
 * @returns A Result containing reusable correspondence or a diagnostic. Replace current centers without reordering the keys.
 */
export function sites(model: SiteSource, layout: Layout): Result<SiteMap> {
  return attempt(
    () => {
      const source = 'surface' in model ? model.surface : model
      const groups = 'surface' in model ? z.array(membership).parse(model.groups) : []
      validate(source)
      const input = resolveLayout(layout)
      const { address, fields, select } = input
      const index = memberships(source, groups)
      const filter = Array.isArray(select) ? undefined : select
      const mask = filter?.mask
      const match = (i: number) =>
        !filter ||
        (['part', 'role', 'site'] as const).every(
          (k) => filter[k] === undefined || groups[i][k] === filter[k],
        )
      const byGroup =
        filter && (filter.part !== undefined || filter.role !== undefined || filter.site !== undefined)
      const selected = Array.isArray(select) ? new Set(select) : undefined
      if (
        (selected &&
          (selected.size !== (select as string[]).length || [...selected].some((k) => !index.has(k)))) ||
        (mask && Object.keys(mask).some((k) => !index.has(k))) ||
        (byGroup && !groups.some((_, i) => match(i)))
      )
        fail('morph.correspondence', ['select'])
      if (address.kind === 'axis') {
        if (Math.hypot(...sub(address.end, address.start)) <= 1e-12 || (fields && fields.length !== 2))
          fail('morph.correspondence', ['address'])
      } else if (!fields || fields.length !== address.centers.length)
        fail('morph.correspondence', ['fields'])
      const rows = source.pointKeys.map((key, i) => {
        const memberships = index.get(key)!
        const weight = mask ? (Object.hasOwn(mask, key) ? mask[key] : 0) : 1
        const active = weight > 0 && (selected ? selected.has(key) : !byGroup || memberships.some(match))
        let station = -1
        if (active && address.kind !== 'axis') {
          if (address.kind === 'stations') {
            const match = address.centers.flatMap((p, j) =>
              Math.hypot(...sub(source.positions[i], p)) < address.radius ? [j] : [],
            )
            if (match.length !== 1) fail('morph.correspondence', ['address', key])
            station = match[0]
          } else station = address.byPoint[key]
          if (!Number.isInteger(station) || !fields?.[station])
            fail('morph.correspondence', ['address', key])
        }
        return { key, station, selected: active, weight: active ? weight : 0, memberships }
      })
      const map = immutable({ source: structuredClone(source), layout: input, groups, rows })
      prepared.add(map)
      return map
    },
    'validation',
    'morph.correspondence',
  )
}
export function prepare(g: Geometry, map: SiteMap) {
  validate(g)
  const base = map.source
  if (base.space !== g.space || base.stage !== g.stage) fail('animation.stage', ['sites'])
  geometry.sameSource(base, g)
  // Serialized rows are evidence to verify, never authority to silently change a mask or station.
  if (!prepared.has(map)) {
    const ref = take(sites({ surface: base, groups: map.groups }, map.layout))
    if (
      map.rows.length !== ref.rows.length ||
      map.rows.some((r, i) => {
        const row = ref.rows[i]
        return (
          r.key !== row.key ||
          r.station !== row.station ||
          r.selected !== row.selected ||
          r.weight !== row.weight ||
          r.memberships.length !== row.memberships.length ||
          r.memberships.some((m, j) => m !== row.memberships[j])
        )
      })
    )
      fail('morph.correspondence', ['sites'])
    if (snapshot.has(map)) prepared.add(map)
  }
  const { address, fields } = shape.parse(map.layout)
  if (map.current) {
    const points = centers.parse(map.current)
    if (address.kind === 'axis') {
      if (points.length !== 2) fail('morph.correspondence', ['current'])
      ;[address.start, address.end] = points
    } else {
      if (points.length !== address.centers.length) fail('morph.correspondence', ['current'])
      address.centers = points
    }
  }
  const axis = address.kind === 'axis' ? sub(address.end, address.start) : null
  const size = axis && dot(axis, axis)
  if (axis && (!size || size <= 1e-24 || (fields && fields.length !== 2)))
    fail('morph.correspondence', ['address'])
  return (positions: readonly Vector[]): Row[] =>
    positions.map((v, i) => {
      const entry = map.rows[i],
        position = xyz(v),
        rest = xyz(base.positions[i])
      if (!entry.selected) return { position, rest, carry: 0, wall: 0, radial: [0, 0, 0] }
      if (address.kind === 'axis') {
        const u = dot(sub(v, address.start), axis!) / size!,
          t = Math.max(0, Math.min(1, u))
        const carry = fields ? fields[0].carry + (fields[1].carry - fields[0].carry) * t : t
        const wall = fields ? fields[0].wall + (fields[1].wall - fields[0].wall) * t : 1
        return { position, rest, carry, wall, radial: xyz(sub(v, add(address.start, mul(axis!, u)))) }
      }
      const k = entry.station
      if (!fields?.[k] || !address.centers[k]) fail('morph.correspondence', ['sites', entry.key])
      return { position, rest, ...fields[k], radial: xyz(sub(v, address.centers[k])) }
    })
}
