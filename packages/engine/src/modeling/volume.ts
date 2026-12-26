import { freeze } from '../declarations.js'
import { determinant, type Affine } from './compile.js'
import type { XYZ } from './schema.js'
import { cross, dot, invalidShape } from './topology.js'

export type DistanceSphereOptions = Readonly<{ id: string; center: XYZ; radius: number }>
export type DistanceCombineOptions = Readonly<{
  id: string
  left: string
  right: string
  operation: 'union' | 'difference'
}>
export type VolumeSampleOptions = Readonly<{
  id: string
  input: string
  origin: XYZ
  spacing: number
  count: XYZ
  edge: 'reject'
}>
export type VolumeSurfaceOptions = Readonly<{
  id: string
  input: string
  method: 'tetra6'
  iso: 0
}>
/** Host budgets for sample storage and the extracted topology. */
export type VolumeLimits = Readonly<{
  maxSamples?: number
  maxBytes?: number
  maxFaces?: number
  maxVertices?: number
}>
export type DistanceField = Readonly<
  { space: 'local'; unit: 'm' } & (
    | ({ kind: 'sphere'; guarantee: 'exact' } & DistanceSphereOptions)
    | {
        id: string
        kind: 'union' | 'difference'
        guarantee: 'signOnly'
        left: DistanceField
        right: DistanceField
      }
  )
>

function point(p: XYZ, key: string) {
  if (!Array.isArray(p) || p.length !== 3) invalidShape('point', [key])
  for (let axis = 0; axis < 3; axis++) if (!Number.isFinite(p[axis])) invalidShape('point', [key, axis])
}

/** Declare a signed distance in local metres, negative inside the sphere. */
export function distanceSphere({ id, center, radius }: DistanceSphereOptions): DistanceField {
  if (!id) invalidShape('id', ['id'])
  point(center, 'center')
  if (!(radius > 0 && Number.isFinite(radius))) invalidShape('radius', ['radius'])
  return freeze({
    id,
    kind: 'sphere',
    space: 'local',
    unit: 'm',
    guarantee: 'exact',
    center: [...center],
    radius,
  } as const)
}

/** Compose two fields without claiming that min/max preserves the distance magnitude. */
export function combineDistance(
  options: DistanceCombineOptions,
  left: DistanceField,
  right: DistanceField,
): DistanceField {
  const { id, operation } = options
  if (!id) invalidShape('id', ['id'])
  if (operation !== 'union' && operation !== 'difference') invalidShape('operation', ['operation'])
  for (const side of ['left', 'right'] as const) {
    const field = side === 'left' ? left : right
    if (!field || field.id !== options[side]) invalidShape('missing', [side])
    if (field.space !== 'local' || field.unit !== 'm') invalidShape('space', [side])
  }
  return Object.freeze({
    id,
    kind: operation,
    left,
    right,
    space: 'local',
    unit: 'm',
    guarantee: 'signOnly',
  })
}

// Compile once per sampling job. A shared branch is evaluated once per point,
// even when both operands of another expression refer to it.
function reader(field: DistanceField) {
  type Step = { field: DistanceField; a: number; b: number }
  const steps: Step[] = []
  const indices = new Map<DistanceField, number>()
  function visit(node: DistanceField): number {
    const known = indices.get(node)
    if (known !== undefined) {
      if (known < 0) invalidShape('cycle', ['input', node.id])
      return known
    }
    indices.set(node, -1)
    const a = node.kind === 'sphere' ? -1 : visit(node.left)
    const b = node.kind === 'sphere' ? -1 : visit(node.right)
    const index = steps.push({ field: node, a, b }) - 1
    indices.set(node, index)
    return index
  }
  const root = visit(field)
  const values = new Float64Array(steps.length)
  function read(x: number, y: number, z: number) {
    for (let i = 0; i < steps.length; i++) {
      const { field: node, a, b } = steps[i]
      if (node.kind === 'sphere') {
        const c = node.center
        values[i] = Math.hypot(x - c[0], y - c[1], z - c[2]) - node.radius
        if (!Number.isFinite(values[i]))
          invalidShape('sample', [node.id, 'point', String(x), String(y), String(z)])
      } else {
        values[i] =
          node.kind === 'union' ? Math.min(values[a], values[b]) : Math.max(values[a], -values[b])
      }
    }
    return values[root]
  }
  function sources() {
    const seen = new Set<number>()
    const active: string[] = []
    function trace(i: number) {
      if (seen.has(i)) return
      seen.add(i)
      const { field: node, a, b } = steps[i]
      if (node.kind === 'sphere') active.push(node.id)
      else {
        if (values[i] === values[a]) trace(a)
        if (values[i] === (node.kind === 'union' ? values[b] : -values[b])) trace(b)
      }
    }
    trace(root)
    return active
  }
  return { read, sources, calls: steps.map((s) => s.field.id) }
}

/** Evaluate a local field and report all active sphere IDs in operand order at a tie. */
export function evaluateDistance(field: DistanceField, p: XYZ, requireExact = false) {
  point(p, 'point')
  if (requireExact && field.guarantee !== 'exact') invalidShape('distanceAccuracy', ['input'])
  const { read, sources } = reader(field)
  return { value: read(...p), sources: sources(), guarantee: field.guarantee }
}

/** Read a world point through a placement. Only similarities preserve exact distances. */
export function evaluatePlacedDistance(
  field: DistanceField,
  matrix: Affine,
  p: XYZ,
  requireExact = false,
) {
  point(p, 'point')
  const det = determinant(matrix)
  if (!det || !Number.isFinite(det) || !matrix.every(Number.isFinite))
    invalidShape('transform', ['matrix'])
  const x: XYZ = [matrix[0], matrix[1], matrix[2]]
  const y: XYZ = [matrix[3], matrix[4], matrix[5]]
  const z: XYZ = [matrix[6], matrix[7], matrix[8]]
  const v: XYZ = [p[0] - matrix[9], p[1] - matrix[10], p[2] - matrix[11]]
  const scale = Math.hypot(...x)
  const tolerance = 16 * Number.EPSILON * scale
  const uniform =
    Math.abs(Math.hypot(...y) - scale) <= tolerance &&
    Math.abs(Math.hypot(...z) - scale) <= tolerance &&
    [dot(x, y), dot(y, z), dot(z, x)].every((d) => Math.abs(d) <= tolerance * scale)
  if (!uniform && requireExact) invalidShape('distanceAccuracy', ['matrix'])
  const local = evaluateDistance(
    field,
    [dot(v, cross(y, z)) / det, dot(v, cross(z, x)) / det, dot(v, cross(x, y)) / det],
    requireExact,
  )
  const value = uniform ? scale * local.value : local.value
  if (!Number.isFinite(value)) invalidShape('sample', ['point'])
  return { ...local, value, guarantee: uniform ? local.guarantee : ('signOnly' as const) }
}

/** Immutable grid. The Float64 buffer is private to the index reader and shared by all consumers. */
export type SampledVolume = VolumeSampleOptions &
  Readonly<{
    unit: 'm'
    space: 'local'
    guarantee: DistanceField['guarantee']
    interpolation: 'tetra6'
    calls: readonly string[]
    byteLength: number
    at: (index: number) => number
  }>

/** Sample a closed XYZ domain in X-major order, checking allocation limits before creating storage. */
export function sampleVolume(
  options: VolumeSampleOptions,
  field: DistanceField,
  limits: VolumeLimits = {},
): SampledVolume {
  const { id, input, origin, spacing, count, edge } = options
  if (!id) invalidShape('id', ['id'])
  if (!field || input !== field.id) invalidShape('missing', ['input'])
  if (field.space !== 'local' || field.unit !== 'm') invalidShape('space', ['input'])
  point(origin, 'origin')
  if (edge !== 'reject') invalidShape('edge', ['edge'])
  if (!(spacing > 0 && Number.isFinite(spacing))) invalidShape('spacing', ['spacing'])
  if (!Array.isArray(count) || count.length !== 3) invalidShape('count', ['count'])
  for (let k = 0; k < 3; k++)
    if (!(Number.isSafeInteger(count[k]) && count[k] >= 2)) invalidShape('count', ['count', k])
  const length = count[0] * count[1] * count[2]
  const bytes = length * Float64Array.BYTES_PER_ELEMENT
  const maxSamples = limits.maxSamples ?? 2 ** 21
  const maxBytes = limits.maxBytes ?? 2 ** 24
  if (
    !Number.isSafeInteger(bytes) ||
    !Number.isSafeInteger(maxSamples) ||
    !Number.isSafeInteger(maxBytes) ||
    length > maxSamples ||
    bytes > maxBytes
  )
    invalidShape('limit', ['count'])
  for (let k = 0; k < 3; k++) {
    let previous = origin[k]
    for (let i = 1; i < count[k]; i++) {
      const next = origin[k] + spacing * i
      if (!(next > previous && Number.isFinite(next))) invalidShape('spacing', ['origin', k, i])
      previous = next
    }
  }
  const { read, calls } = reader(field)
  const samples = new Float64Array(length)
  let index = 0
  for (let z = 0; z < count[2]; z++)
    for (let y = 0; y < count[1]; y++)
      for (let x = 0; x < count[0]; x++)
        samples[index++] = read(
          origin[0] + spacing * x,
          origin[1] + spacing * y,
          origin[2] + spacing * z,
        )
  return freeze({
    id,
    input,
    origin: [...origin],
    spacing,
    count: [count[0], count[1], count[2]],
    edge,
    calls,
    byteLength: bytes,
    unit: 'm',
    space: 'local',
    guarantee: field.guarantee,
    interpolation: 'tetra6',
    at: (i: number) => {
      if (!Number.isSafeInteger(i) || i < 0 || i >= samples.length)
        invalidShape('bounds', ['index', String(i)])
      return samples[i]
    },
  } as const)
}

/** Interpolate in the same tetrahedron used by extraction, including the upper boundary. */
export function readVolume(grid: SampledVolume, p: XYZ): number {
  point(p, 'point')
  const { count, origin, spacing, at } = grid
  const strides = [1, count[0], count[0] * count[1]]
  let base = 0
  const fractions = p.map((value, k) => {
    const coordinate = (i: number) => origin[k] + spacing * i
    let lo = 0,
      hi = count[k] - 1
    if (value < origin[k] || value > coordinate(hi)) invalidShape('bounds', ['point', k, String(value)])
    // Search actual, rounded coordinates so an exact sample reads back exactly even at large offsets.
    while (hi - lo > 1) {
      const middle = Math.floor((lo + hi) / 2)
      if (value < coordinate(middle)) hi = middle
      else lo = middle
    }
    base += strides[k] * lo
    return (value - coordinate(lo)) / (coordinate(hi) - coordinate(lo))
  })
  const [a, b, c] = [0, 1, 2].sort((x, y) => fractions[y] - fractions[x] || x - y)
  const u = fractions[a],
    v = fractions[b],
    w = fractions[c]
  const first = base + strides[a],
    second = first + strides[b]
  const value =
    (1 - u) * at(base) + (u - v) * at(first) + (v - w) * at(second) + w * at(second + strides[c])
  if (!Number.isFinite(value)) invalidShape('sample', ['point', ...p.map(String)])
  return value
}

export { extractVolumeSurface, type VolumeReport } from './volume-surface.js'
