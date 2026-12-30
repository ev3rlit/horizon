import { z } from 'zod'
import { geometry, sub, add, mul, dot, type Geometry, type Vector } from 'everlight-engine/geometry'
import { attempt, type Result } from 'everlight-engine/result'
import { fail, vec, type Row } from './field.js'

const influence = z.number().min(0).max(1)
const weights = z.strictObject({ carry: influence, wall: influence })
const centers = z.array(vec).nonempty()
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
  select: z.array(z.string()).optional(),
  contract: z.literal('section@1').optional(),
})
export type Layout = z.input<typeof shape>
type Entry = { key: string; station: number; selected: boolean }
export type SiteMap = Readonly<{ source: Geometry; layout: Layout; rows: readonly Entry[] }>
const xyz = (v: Vector): [number, number, number] => [v[0], v[1], v[2]]
export function immutable<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj)
    for (const child of Object.values(obj)) immutable(child)
  }
  return obj
}
function validate(source: Geometry) {
  geometry.sameSource(source, geometry.create(source))
  if (source.winding.length !== source.faceKeys.length || source.winding.some((w) => Math.abs(w) !== 1))
    fail('morph.correspondence')
}
/** Bind moving positions by original keys. Never reclassify a moving point by proximity. */
export function sites(source: Geometry, layout: Layout): Result<SiteMap> {
  return attempt(
    () => {
      validate(source)
      const input = shape.parse(layout)
      const { address, fields } = input
      const keys = new Set(source.pointKeys)
      const selected = new Set(input.select ?? keys)
      if (
        selected.size !== (input.select?.length ?? keys.size) ||
        [...selected].some((k) => !keys.has(k))
      )
        fail('morph.correspondence', ['select'])
      if (address.kind === 'axis') {
        if (Math.hypot(...sub(address.end, address.start)) <= 1e-12 || (fields && fields.length !== 2))
          fail('morph.correspondence', ['address'])
      } else if (!fields || fields.length !== address.centers.length)
        fail('morph.correspondence', ['fields'])
      const rows = source.pointKeys.map((key, i) => {
        const active = selected.has(key)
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
        return { key, station, selected: active }
      })
      return immutable({ source: structuredClone(source), layout: input, rows })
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
  if (map.rows.length !== base.positions.length || map.rows.some((r, i) => r.key !== base.pointKeys[i]))
    fail('morph.correspondence', ['sites'])
  const { address, fields } = shape.parse(map.layout)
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
