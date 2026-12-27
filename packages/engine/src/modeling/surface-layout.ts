import { z } from 'zod'
import { id } from '../identifier.js'
import { EngineFault, issue, type SourcePath, type ErrorContext } from '../result.js'

const side = z.enum(['u0', 'u1', 'v0', 'v1'])
const vector = z.tuple([z.number(), z.number(), z.number()])
const count = z.int().min(1).max(256)
const patch = z.strictObject({
  id,
  net: z.array(z.array(id).length(4)).length(4),
  segments: z.tuple([count, count]),
  material: id,
  uv: z.tuple([z.number(), z.number(), z.number(), z.number()]),
})
const seam = z.strictObject({
  id,
  a: z.tuple([id, side]),
  b: z.tuple([id, side]),
  reverse: z.boolean(),
  continuity: z.enum(['crease', 'G1', 'G2']),
})
export const surfaceNetworkSchema = z.strictObject({
  id,
  points: z.record(id, vector),
  patches: z.array(patch).min(1).max(256),
  seams: z.array(seam).max(512),
})
export const surfaceOffsetSchema = z.strictObject({
  id,
  input: id,
  weights: z.record(id, z.number().min(0).max(1)),
  delta: vector,
})
export type SurfaceNetwork = z.infer<typeof surfaceNetworkSchema>
export type SurfacePatch = z.infer<typeof patch>
export type SurfaceSeam = z.infer<typeof seam>
export type SurfaceSide = z.infer<typeof side>
export type SurfaceOffset = z.infer<typeof surfaceOffsetSchema>

export function reject(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(
    issue('model.' + code, { kind: 'rejection', phase: 'validation', path, context }),
  )
}
export function edgeKeys({ net }: SurfacePatch, side: SurfaceSide) {
  const end = side[1] === '1' ? 3 : 0
  return side[0] === 'u' ? net.map((row) => row[end]) : net[end]
}

// Both opposing edges of one patch share a subdivision count. Join the relevant
// dimensions, not whole patches, since one seam may rotate a chart by 90°.
export function surfaceLayout(net: SurfaceNetwork, preview = false) {
  const indices = new Map<string, number>()
  const slots = new Map<string, { seam: SurfaceSeam; flip: boolean }>()
  const counts: number[] = []
  if (Object.keys(net.points).length > 4096) reject('limit', ['points'])
  net.patches.forEach((p, i) => {
    if (indices.has(p.id)) reject('duplicateId', ['patches', i, 'id'])
    indices.set(p.id, i)
    if (p.uv[0] === p.uv[2] || p.uv[1] === p.uv[3]) reject('uv', ['patches', i, 'uv'])
    p.net.forEach((row, j) =>
      row.forEach((key, k) => {
        if (!Object.hasOwn(net.points, key)) reject('missing', ['patches', i, 'net', j, k], { key })
      }),
    )
    p.segments.forEach((n, axis) => {
      if ((n & (n - 1)) !== 0) reject('segments', ['patches', i, 'segments', axis])
    })
    counts.push(...p.segments.map((x) => (preview ? Math.max(1, x / 2) : x)))
  })
  const parent = counts.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const names = new Set<string>()
  net.seams.forEach((s, i) => {
    if (names.has(s.id)) reject('duplicateId', ['seams', i, 'id'])
    names.add(s.id)
    const parse = (field: 'a' | 'b') => {
      const [name, side] = s[field],
        key = name + '/' + side
      const p = indices.get(name) ?? reject('missing', ['seams', i, field, 0])
      if (slots.has(key)) reject('seamOwner', ['seams', i, field])
      slots.set(key, { seam: s, flip: field === 'b' && s.reverse })
      return {
        axis: root(p * 2 + (side[0] === 'u' ? 1 : 0)),
        keys: edgeKeys(net.patches[p], side),
        forward: side === 'u1' || side === 'v0',
      }
    }
    const a = parse('a'),
      b = parse('b')
    if (
      a.keys.some((k, j) => k !== b.keys[s.reverse ? 3 - j : j]) ||
      (a.forward === b.forward) !== s.reverse
    )
      reject('seamOrder', ['seams', i, 'reverse'], { seam: s.id })
    parent[b.axis] = a.axis
    counts[a.axis] = Math.max(counts[a.axis], counts[b.axis])
  })
  let triangles = 0
  const sizes = net.patches.map((_, i) => {
    const u = counts[root(i * 2)],
      v = counts[root(i * 2 + 1)]
    triangles += 2 * u * v
    return [u, v] as const
  })
  if (triangles > 131072) reject('limit', ['patches'], { triangles })
  return { slots, sizes, indices, triangles }
}
export function validateOffset(network: SurfaceNetwork, offset: SurfaceOffset) {
  if (!Object.keys(offset.weights).length) reject('missing', ['weights'])
  for (const name of Object.keys(offset.weights)) {
    if (!Object.hasOwn(network.points, name)) reject('missing', ['weights', name])
  }
}
