import type { Vec3 } from '../scene/types'
import { add, cross, dot, scaleVector, subtract } from '../scene/math'
import { fail } from '../ir/fault'
import { projectPoints, splatDisc } from '../far/space/alternatives'
import type { SpaceEye } from '../far/space/hierarchy'
import type { Ray } from '../far/space/brick'
import { envelope, unpack, ray, vec } from './domains/codec'

export type Sample = Readonly<{
  id: string
  sourceId?: string
  /** Local offset in metres from Block.origin, not a narrowed world position. */
  center: Vec3
  color: Vec3
  /** Search support for this sample alone, independent of its surface support. */
  radius: number
  normal?: Vec3
  tangent?: Vec3
  radii?: readonly [number, number]
}>
export type Block = Readonly<{
  origin: Vec3
  /** Local quantization spacing. 0 retains the input coordinates exactly. */
  stepM: number
  samples: readonly Sample[]
  measurementErrorM?: number
  spacingM?: number
}>
const length = (x: number) => x > 0 && Number.isFinite(x)
const name = (x: string) => typeof x === 'string' && !!x.trim()

export function block(input: Block): Block {
  const { stepM, measurementErrorM, spacingM } = input
  const origin = vec(input.origin)
  if (
    !Number.isFinite(stepM) ||
    stepM < 0 ||
    (spacingM !== undefined && !length(spacingM)) ||
    (measurementErrorM !== undefined && (!Number.isFinite(measurementErrorM) || measurementErrorM < 0))
  )
    fail('pointBlock', [], 'Invalid quantization, spacing or measurement uncertainty.')
  const ids = new Set<string>()
  const samples = input.samples.map((s, i): Sample => {
    if (
      !name(s.id) ||
      ids.has(s.id) ||
      (s.sourceId !== undefined && !name(s.sourceId)) ||
      !length(s.radius)
    )
      fail('pointSample', [i], 'Expected a unique sample ID and a finite positive radius.')
    ids.add(s.id)
    const color = vec(s.color)
    if (color.some((v) => v < 0)) fail('pointColor', [i], 'Expected nonnegative linear colour.')
    const local = vec(s.center)
    const quantize = (v: number) => {
      if (stepM === 0) return v
      const k = Math.round(v / stepM)
      if (k < -2147483648 || k > 2147483647)
        fail('pointRange', [i], 'Split the local block before quantization.')
      return (k || 0) * stepM
    }
    const center: Vec3 = [quantize(local[0]), quantize(local[1]), quantize(local[2])]
    vec(add(origin, center))
    const raw = {
      id: s.id,
      ...(s.sourceId !== undefined ? { sourceId: s.sourceId } : {}),
      center,
      color,
      radius: s.radius,
    }
    if (s.normal === undefined && s.tangent === undefined && s.radii === undefined) return raw
    if (
      !s.normal ||
      !s.tangent ||
      !s.radii ||
      s.radii.length !== 2 ||
      !length(s.radii[0]) ||
      !length(s.radii[1])
    )
      fail('pointFrame', [i], 'A surface sample needs both frame axes and positive radii.')
    const normal = vec(s.normal),
      tangent = vec(s.tangent)
    if (
      Math.abs(Math.hypot(...normal) - 1) > 1e-6 ||
      Math.abs(Math.hypot(...tangent) - 1) > 1e-6 ||
      Math.abs(dot(normal, tangent)) > 1e-6 ||
      !Math.hypot(...cross(normal, tangent))
    )
      fail('pointFrame', [i], 'Expected orthonormal surfel axes.')
    return { ...raw, normal, tangent, radii: [s.radii[0], s.radii[1]] }
  })
  return {
    origin,
    stepM,
    samples,
    ...(measurementErrorM === undefined ? {} : { measurementErrorM }),
    ...(spacingM === undefined ? {} : { spacingM }),
  }
}

export function world(b: Block, s: Sample): Vec3 {
  return add(b.origin, s.center)
}
export function project(b: Block, eye: SpaceEye) {
  return projectPoints(
    b.samples.map((s) => ({ id: s.id, center: world(b, s), radius: s.radius })),
    eye,
  )
}
export type Hit = Readonly<{ id: string; sample: Sample; distance: number; point: Vec3 }>
function closer(distance: number, s: Sample, prior: Hit | null) {
  return !prior || distance < prior.distance || (distance === prior.distance && s.id < prior.id)
}

/** Select the original sample by the centre's depth and declared support.
 * An ID from this query is not evidence that there is a continuous surface. */
export function select(b: Block, input: Ray): Hit | null {
  const { origin, direction } = ray(input)
  const local = subtract(origin, b.origin)
  let hit: Hit | null = null
  for (const s of b.samples) {
    const delta = subtract(s.center, local)
    const distance = dot(delta, direction)
    if (distance < 0 || !closer(distance, s, hit)) continue
    const offset = subtract(delta, scaleVector(direction, distance))
    if (dot(offset, offset) <= s.radius * s.radius)
      hit = { id: s.id, sample: s, distance, point: world(b, s) }
  }
  return hit
}
/** The actual front-facing tangent plane owns the hit. Do not fill a hole from
 * the next layer's neighbourhood, or infer unobserved planes from raw points. */
export function surface(b: Block, input: Ray): Hit | null {
  const r = ray(input)
  const local = { origin: subtract(r.origin, b.origin), direction: r.direction }
  let hit: Hit | null = null
  for (const s of b.samples) {
    if (!s.normal || !s.tangent || !s.radii)
      fail('pointSurface', [s.id], 'Missing explicit surface frame and radii.')
    const candidate = splatDisc(local, s.center, s.normal, s.tangent, s.radii)
    if (candidate && closer(candidate.distance, s, hit))
      hit = { id: s.id, sample: s, distance: candidate.distance, point: add(b.origin, candidate.point) }
  }
  return hit
}

export type Node = Readonly<{
  id: string
  data: Block
  count: number
  children: readonly Node[]
}>
/** A replacement hierarchy over original IDs. An internal representative is
 * only a preview. The leaves contain each original sample exactly once. */
export function hierarchy(id: string, b: Block, limit: number): Node {
  if (!name(id) || !Number.isSafeInteger(limit) || limit <= 0)
    fail('pointHierarchy', [], 'Invalid root ID or page capacity.')
  function build(id: string, rows: readonly Sample[]): Node {
    const count = rows.length
    if (count <= limit) return { id, data: { ...b, samples: rows }, count, children: [] }
    const extents = [0, 1, 2].map((i) => {
      let lo = Infinity,
        hi = -Infinity
      for (const s of rows) {
        lo = Math.min(lo, s.center[i])
        hi = Math.max(hi, s.center[i])
      }
      return hi - lo
    })
    const axis = extents.indexOf(Math.max(...extents))
    const sorted = [...rows].sort((a, z) => a.center[axis] - z.center[axis] || (a.id < z.id ? -1 : 1))
    const mid = Math.floor(count / 2)
    const samples = Array.from(
      { length: limit },
      (_, i) => sorted[Math.floor(((i + 0.5) * count) / limit)],
    )
    return {
      id,
      count,
      data: { ...b, samples },
      children: [build(id + '/0', sorted.slice(0, mid)), build(id + '/1', sorted.slice(mid))],
    }
  }
  return build(id, b.samples)
}

/** Publish either a complete child set or a resident parent. Never add a
 * child on top of the same parent's subsample, even on partial arrival. */
export function cut(root: Node, resident: (id: string) => boolean) {
  const missing: string[] = []
  function visit(node: Node): Node[] | null {
    if (node.children.length) {
      const children = node.children.map(visit)
      if (children.every((c) => c !== null)) return children.flat()
    }
    if (resident(node.id)) return [node]
    missing.push(node.id)
    return null
  }
  const nodes = visit(root)
  return {
    nodes,
    missing,
    complete: nodes !== null && nodes.every((n) => n.count === n.data.samples.length),
  }
}

type Row = [id: string, sourceId: string | null, surfel: boolean]
type Header = Omit<Block, 'samples'> & { rows: Row[] }
function stride(stepM: number, surfel: boolean) {
  return (stepM ? 12 : 24) + 32 + (surfel ? 64 : 0)
}
/** Keep arbitrary source IDs lossless, with a compact position stream when
 * a quantization bound is declared. All offsets are little-endian. */
export function encode(b: Block) {
  const { samples, ...grid } = b
  const rows: Row[] = samples.map((s) => [s.id, s.sourceId ?? null, !!s.normal])
  const bytes = new Uint8Array(rows.reduce((n, r) => n + stride(b.stepM, r[2]), 0))
  const view = new DataView(bytes.buffer)
  let at = 0
  const put = (v: number) => {
    view.setFloat64(at, v, true)
    at += 8
  }
  for (const s of samples) {
    for (const v of s.center) {
      if (b.stepM) {
        view.setInt32(at, Math.round(v / b.stepM), true)
        at += 4
      } else put(v)
    }
    s.color.forEach(put)
    put(s.radius)
    if (s.normal) {
      s.normal.forEach(put)
      s.tangent!.forEach(put)
      s.radii!.forEach(put)
    }
  }
  return envelope('PNT1', { ...grid, rows }, bytes)
}
export function decode(bytes: Uint8Array): Block {
  const { header, payload } = unpack<Header>('PNT1', bytes)
  const { rows, stepM } = header
  if (
    !Array.isArray(rows) ||
    rows.some((r) => !Array.isArray(r) || r.length !== 3 || typeof r[2] !== 'boolean') ||
    payload.length !== rows.reduce((n, r) => n + stride(stepM, r[2]), 0)
  )
    fail('pointPage', [], 'Point table and payload do not agree.')
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  let at = 0
  function get() {
    const x = view.getFloat64(at, true)
    at += 8
    return x
  }
  function offset() {
    if (!stepM) return get()
    const x = view.getInt32(at, true)
    at += 4
    return x * stepM
  }
  const samples = rows.map(([id, sourceId, surfel]): Sample => {
    const center: Vec3 = [offset(), offset(), offset()]
    const color: Vec3 = [get(), get(), get()]
    const radius = get()
    const raw = { id, ...(sourceId === null ? {} : { sourceId }), center, color, radius }
    return surfel
      ? { ...raw, normal: [get(), get(), get()], tangent: [get(), get(), get()], radii: [get(), get()] }
      : raw
  })
  return block({ ...header, samples })
}
