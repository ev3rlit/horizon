import { z } from 'zod'
import {
  add,
  sub,
  unit,
  cross,
  mul,
  geometry,
  type Vector,
  type Geometry,
} from 'everlight-engine/geometry'
import { bridgeLoops } from 'everlight-engine/modeling'
import { animationCall, animationRefSchema } from 'everlight-engine/animation'
import { fail, parents, ref, type Fragment, type SurfaceRef } from './field.js'
import { validFaces } from './offset-surface.js'

const loop = z.strictObject({ points: z.array(z.string()).min(3), cutFaces: z.array(z.string()) })
const weights = z.array(z.strictObject({ key: z.string(), factor: z.number().nonnegative() })).nonempty()
export const bridgeSchema = z.strictObject({
  id: z.string().min(1),
  lowerLoop: loop,
  upperLoop: loop,
  inset: z.array(weights),
  steps: z.int().positive().max(1024),
  handles: z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
  flip: z.boolean(),
  lower: animationRefSchema,
  upper: animationRefSchema,
})
export type BridgeOptions = Omit<z.input<typeof bridgeSchema>, 'lower' | 'upper'>
export type EdgeSample = { point: Vector; normal: Vector }
function check(o: BridgeOptions) {
  const n = o.lowerLoop.points.length,
    m = o.upperLoop.points.length
  if (
    new Set(o.lowerLoop.points).size !== n ||
    new Set(o.upperLoop.points).size !== m ||
    (o.inset.length ? o.inset.length !== n : n !== m)
  )
    fail('morph.correspondence', ['inset'])
  for (const [i, entry] of o.inset.entries())
    if (Math.abs(entry.reduce((a, p) => a + p.factor, 0) - 1) > 1e-9)
      fail('morph.correspondence', ['inset', i])
}
/**
 * Join two ordered boundaries into a new surface in the animation graph.
 * @param options - Unique point keys per loop, 1 to 1024 steps, nonnegative handles and optional normalized inset weights.
 * @param lower - Lower surface input or fragment in the same space, stage and clock as the upper surface.
 * @param upper - Upper surface with corresponding keys in loop order or an explicit inset per lower point.
 * @returns A fragment selecting the joint surface. The node also exposes the trimmed lower and upper surfaces.
 */
export function bridge(options: BridgeOptions, lower: SurfaceRef, upper: SurfaceRef): Fragment {
  const data = bridgeSchema.parse({ ...options, lower: ref(lower), upper: ref(upper) })
  check(data)
  return animationCall('morph.bridge@1', data, 'surface', ...parents(lower, upper))
}

const at = (a: Float32Array, i: number) => [a[3 * i], a[3 * i + 1], a[3 * i + 2]]
/**
 * Prepare a fixed index buffer for a cubic bridge between moving rings.
 * @param count - Number of corresponding samples on each ring, at least three.
 * @param rimCount - Number of additional rim samples, or zero to omit the rim.
 * @param steps - Integer subdivision count from 1 to 1024.
 * @param handles - Two nonnegative tangent lengths relative to the distance between each pair of endpoints.
 * @param flip - Reverse the winding and tangent orientation for the opposite loop order.
 * @returns Indices, an evaluator for ordered point and normal samples, and a contributor lookup by vertex index.
 */
export function bindBridge(
  count: number,
  rimCount: number,
  steps: number,
  handles: readonly [number, number],
  flip = false,
) {
  if (
    ![count, rimCount, steps].every(Number.isSafeInteger) ||
    steps < 1 ||
    steps > 1024 ||
    count < 3 ||
    rimCount < 0 ||
    handles.some((v) => !Number.isFinite(v) || v < 0)
  )
    fail('morph.correspondence')
  const ring = (j: number) => Array.from({ length: count }, (_, i) => j * count + i)
  const cap = (steps + 1) * count,
    faces: number[] = []
  for (let j = 0; j < steps; j++) faces.push(...bridgeLoops(ring(j), ring(j + 1), flip))
  if (rimCount)
    faces.push(
      ...bridgeLoops(
        ring(steps),
        Array.from({ length: rimCount }, (_, i) => cap + i),
        flip,
      ),
    )
  const indices = Uint32Array.from(faces)
  function evaluate(lower: EdgeSample[], upper: EdgeSample[], rim: EdgeSample[] = []) {
    if (lower.length !== count || upper.length !== count || rim.length !== rimCount)
      fail('morph.correspondence')
    const positions = new Float32Array(3 * (cap + rimCount)),
      normals = new Float32Array(positions.length)
    function copy(samples: EdgeSample[], offset: number) {
      samples.forEach(({ point, normal }, i) => {
        positions.set(point, 3 * (offset + i))
        normals.set(unit(normal), 3 * (offset + i))
      })
    }
    copy(lower, 0)
    copy(upper, steps * count)
    copy(rim, cap)
    const along = (j: number, i: number) =>
      sub(
        at(positions, j * count + ((i + 1) % count)),
        at(positions, j * count + ((i + count - 1) % count)),
      )
    const tangent = (j: number, i: number) =>
      mul(unit(cross(along(j, i), at(normals, j * count + i))), flip ? -1 : 1)
    for (let i = 0; i < count; i++) {
      const a = at(positions, i),
        d = at(positions, steps * count + i)
      const length = Math.hypot(...sub(d, a))
      const b = add(a, mul(tangent(0, i), length * handles[0])),
        c = sub(d, mul(tangent(steps, i), length * handles[1]))
      for (let j = 1; j < steps; j++) {
        const t = j / steps,
          s = 1 - t
        positions.set(
          add(
            add(mul(a, s * s * s), mul(b, 3 * s * s * t)),
            add(mul(c, 3 * s * t * t), mul(d, t * t * t)),
          ),
          3 * (j * count + i),
        )
      }
    }
    for (let j = 1; j < steps; j++)
      for (let i = 0; i < count; i++) {
        const v = j * count + i,
          long = sub(at(positions, v + count), at(positions, v - count))
        normals.set(mul(unit(cross(long, along(j, i))), flip ? -1 : 1), 3 * v)
      }
    return { positions, normals }
  }
  // Direct endpoint coefficients and the additional signed tangent terms.
  // Handle lengths are relative to the current distance between the endpoints.
  function contributors(index: number) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= cap + rimCount)
      fail('morph.correspondence', ['index'])
    if (index >= cap) return [{ side: 'rim' as const, index: index - cap, weight: 1, handle: 0 }]
    const t = Math.floor(index / count) / steps,
      s = 1 - t,
      station = index % count
    return [
      {
        side: 'lower' as const,
        index: station,
        weight: s * s * (1 + 2 * t),
        handle: 3 * s * s * t * handles[0],
      },
      {
        side: 'upper' as const,
        index: station,
        weight: t * t * (1 + 2 * s),
        handle: -3 * s * t * t * handles[1],
      },
    ].filter((c) => c.weight > 0)
  }
  return { indices, evaluate, contributors }
}
function boundary(g: Geometry) {
  const keys = new Map(g.pointKeys.map((k, i) => [k, i]))
  const normal = g.normals ? g : geometry.directions(g)
  return (key: string): EdgeSample => {
    const i = keys.get(key)
    if (i === undefined) fail('morph.correspondence', [key])
    const corner = g.corners.indexOf(i)
    if (corner < 0) fail('morph.correspondence', [key])
    return { point: g.positions[i], normal: normal.normals![corner] }
  }
}
function trim(g: Geometry, cut: string[]) {
  if (!cut.length) return g
  const skip = new Set(cut)
  if (skip.size !== cut.length || cut.some((k) => !g.faceKeys.includes(k)))
    fail('morph.correspondence', ['cutFaces'])
  const keep = g.faceKeys.map((k) => !skip.has(k))
  const take = <T>(a: readonly T[]) => a.filter((_, i) => keep[Math.floor(i / 3)])
  return {
    ...g,
    topology: JSON.stringify([g.topology, cut]),
    faceKeys: g.faceKeys.filter((_, i) => keep[i]),
    winding: g.winding.filter((_, i) => keep[i]),
    cornerKeys: take(g.cornerKeys),
    corners: take(g.corners),
    ...(g.normals && { normals: take(g.normals) }),
    ...(g.tangents && { tangents: take(g.tangents) }),
    ...(g.uv && { uv: take(g.uv) }),
  }
}
export function linkBridge(o: BridgeOptions) {
  check(o)
  const topology = bindBridge(
    o.lowerLoop.points.length,
    o.inset.length ? o.upperLoop.points.length : 0,
    o.steps,
    o.handles,
    o.flip,
  )
  return (lower: Geometry, upper: Geometry) => {
    if (lower.space !== upper.space || lower.stage !== upper.stage) fail('animation.stage')
    const a = boundary(lower),
      b = boundary(upper)
    const first = o.lowerLoop.points.map(a),
      rim = o.upperLoop.points.map(b)
    const second = o.inset.length
      ? o.inset.map((list) => {
          const sum = (key: keyof EdgeSample) =>
            list.reduce<Vector>((v, p) => add(v, mul(b(p.key)[key], p.factor)), [0, 0, 0])
          return { point: sum('point'), normal: sum('normal') }
        })
      : rim
    const shape = topology.evaluate(first, second, o.inset.length ? rim : [])
    const corners = Array.from(topology.indices)
    const geometryInput = geometry.create({
      key: o.id,
      space: lower.space,
      topology: JSON.stringify([
        lower.topology,
        upper.topology,
        o.lowerLoop,
        o.upperLoop,
        o.steps,
        o.flip,
      ]),
      revision: JSON.stringify([lower.revision, upper.revision, o.inset, o.handles]),
      positions: Array.from({ length: shape.positions.length / 3 }, (_, i) => at(shape.positions, i)),
      corners,
      normals: corners.map((i) => at(shape.normals, i)),
    })
    const surface = validFaces({
      ...geometryInput,
      stage: lower.stage,
      sample: Math.max(lower.sample, upper.sample) + 1,
    })
    return {
      surface,
      lower: trim(lower, o.lowerLoop.cutFaces),
      upper: trim(upper, o.upperLoop.cutFaces),
    }
  }
}
