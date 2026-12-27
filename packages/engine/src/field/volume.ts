import { transform as affine, frame, type FrameMap, type Vec3, type Mat4 } from '../spatial/index.js'
import {
  prepareSurface,
  surfaceDistance,
  type DistanceSurface,
  type TriangleSurface,
  type InsideSign,
} from './distance.js'
export type { DistanceSurface, TriangleSurface, InsideSign } from './distance.js'
export type VolumeField = Readonly<{
  space: string
  revision?: string
  clock?: string
  sampledAt?: number
  expiresAt?: number
  unit: string
  origin: Vec3
  step: Vec3
  size: Vec3
  values: readonly number[]
}>
const axes = [0, 1, 2] as const
function vec(fn: (i: 0 | 1 | 2) => number): Vec3 {
  const v = axes.map(fn)
  if (!v.every(Number.isFinite)) throw RangeError('field.vector')
  return [v[0], v[1], v[2]]
}
/** Validate and detach a finite scalar grid with positive spacing. */
function scalar(f: VolumeField): VolumeField {
  if (
    !f.space ||
    !f.unit ||
    (f.sampledAt !== undefined && !Number.isFinite(f.sampledAt)) ||
    (f.expiresAt !== undefined &&
      (!Number.isFinite(f.expiresAt) || f.sampledAt === undefined || f.expiresAt < f.sampledAt)) ||
    !axes.every(
      (i) =>
        Number.isSafeInteger(f.size[i]) &&
        f.size[i] >= 2 &&
        Number.isFinite(f.origin[i]) &&
        Number.isFinite(f.step[i]) &&
        f.step[i] > 0,
    ) ||
    f.size[0] * f.size[1] * f.size[2] !== f.values.length ||
    !Array.from(f.values).every(Number.isFinite)
  )
    throw RangeError('field.grid')
  return Object.freeze({
    ...f,
    origin: Object.freeze(vec((i) => f.origin[i])),
    step: Object.freeze(vec((i) => f.step[i])),
    size: Object.freeze(vec((i) => f.size[i])),
    values: Object.freeze([...f.values]),
  })
}
function read(f: VolumeField, point: Vec3, axis = -1) {
  const p = vec((i) => {
    const x = (point[i] - f.origin[i]) / f.step[i],
      hi = f.size[i] - 1
    const eps = Number.EPSILON * 32 * Math.max(1, hi)
    return x < 0 && x >= -eps ? 0 : x > hi && x <= hi + eps ? hi : x
  })
  if (axes.some((i) => p[i] < 0 || p[i] > f.size[i] - 1)) throw RangeError('field.outside')
  const cell = vec((i) => Math.min(f.size[i] - 2, Math.floor(p[i])))
  let sum = 0
  for (let k = 0; k < 8; k++) {
    const j = vec((i) => cell[i] + ((k >> i) & 1))
    let w = 1
    for (const i of axes)
      w *= axis === i ? (j[i] === cell[i] ? -1 : 1) / f.step[i] : 1 - Math.abs(p[i] - j[i])
    sum += w * f.values[j[0] + f.size[0] * (j[1] + f.size[1] * j[2])]
  }
  if (!Number.isFinite(sum)) throw RangeError('field.nonFinite')
  return sum
}
export type Flow = readonly [VolumeField, VolumeField, VolumeField]
/** Combine three scalar volumes having the same coordinate grid and units. */
function vector(x: VolumeField, y: VolumeField, z: VolumeField): Flow {
  if (
    [y, z].some(
      (b) =>
        x.space !== b.space ||
        x.unit !== b.unit ||
        x.revision !== b.revision ||
        x.clock !== b.clock ||
        x.sampledAt !== b.sampledAt ||
        x.expiresAt !== b.expiresAt ||
        axes.some(
          (i) => x.size[i] !== b.size[i] || x.origin[i] !== b.origin[i] || x.step[i] !== b.step[i],
        ),
    )
  )
    throw RangeError('field.domain')
  return Object.freeze([x, y, z] as const)
}
/** Return the displacement from the supplied centre. */
function radial(p: Vec3, center: Vec3) {
  return vec((i) => p[i] - center[i])
}
/** Return Euclidean distance in the common frame. */
function distance(p: Vec3, q: Vec3 | TriangleSurface) {
  if ('corners' in q) {
    if (
      q.corners.length % 3 ||
      q.corners.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= q.positions.length)
    )
      throw RangeError('field.surface')
    return surfaceDistance(q, p)
  }
  return Math.hypot(...radial(p, q))
}
function validateTime(f: VolumeField, t?: number) {
  if (
    t !== undefined &&
    (!Number.isFinite(t) ||
      (f.sampledAt !== undefined && t < f.sampledAt) ||
      (f.expiresAt !== undefined && t > f.expiresAt))
  )
    throw RangeError('field.expired')
}
function velocity(f: Flow) {
  vector(...f)
  if (f[0].unit !== 'm/s') throw RangeError('field.velocity')
}
function move(f: Flow, p: Vec3, dt: number) {
  return vec((i) => p[i] + dt * read(f[i], p))
}
type Advected = { field: VolumeField; outside: number; integralChange: number }
/** Advance a point by Euler integration in a velocity field. */
function advect(f: Flow, p: Vec3, seconds: number): Vec3
/** Backtrace scalar samples in a velocity field using an explicit exterior policy. */
function advect(f: Flow, source: VolumeField, seconds: number, boundary: 'reject' | 'clamp'): Advected
function advect(
  f: Flow,
  p: Vec3 | VolumeField,
  seconds: number,
  boundary: 'reject' | 'clamp' = 'reject',
) {
  velocity(f)
  if (!Number.isFinite(seconds)) throw RangeError('field.time')
  if (!('space' in p)) return move(f, p as Vec3, seconds)
  const source = p as VolumeField
  if (seconds < 0) throw RangeError('field.time')
  vector(source, { ...f[0], unit: source.unit }, source)
  const { origin, step, size } = source
  let outside = 0
  const values = source.values.map((_, index) => {
    const at = vec(
      (i) => origin[i] + (Math.floor(index / [1, size[0], size[0] * size[1]][i]) % size[i]) * step[i],
    )
    const previous = move(f, at, -seconds)
    const clipped = vec((i) =>
      Math.min(origin[i] + (size[i] - 1) * step[i], Math.max(origin[i], previous[i])),
    )
    if (previous.some((v, i) => v !== clipped[i])) {
      outside++
      if (boundary !== 'clamp') throw RangeError('field.outside')
    }
    return read(source, clipped)
  })
  const field = scalar({ ...source, values })
  return { field, outside, integralChange: integrate(field).value - integrate(source).value }
}
type Region = Readonly<{ min: Vec3; max: Vec3 }>
/** Integrate a trilinear grid over a clipped box with one exact midpoint per cell. */
function integrate(
  f: VolumeField,
  region?: Region,
): { value: number; unit: string; roundoffEstimate: number; cells: number }
/** Follow a point along bounded uniform Euler steps through a velocity field. */
function integrate(f: Flow, p: Vec3, seconds: number, n: number): Vec3
function integrate(f: Flow | VolumeField, input?: Vec3 | Region, seconds = 0, n = 1) {
  if (Array.isArray(f)) {
    const flow = f as Flow
    velocity(flow)
    if (!Number.isInteger(n) || n < 1 || n > 4096) throw RangeError('field.steps')
    let p = input as Vec3
    for (let i = 0; i < n; i++) p = move(flow, p, seconds / n)
    return p
  }
  const grid = f as VolumeField
  const { origin, step, size } = grid
  const high = vec((i) => origin[i] + step[i] * (size[i] - 1))
  const { min, max } = (input as Region) ?? { min: origin, max: high }
  if (!axes.every((i) => min[i] >= origin[i] && min[i] <= max[i] && max[i] <= high[i]))
    throw RangeError('field.region')
  let value = 0,
    magnitude = 0,
    cells = 0
  for (let k = 0; k < size[2] - 1; k++)
    for (let j = 0; j < size[1] - 1; j++)
      for (let i = 0; i < size[0] - 1; i++) {
        const index = [i, j, k]
        const lo = vec((a) => Math.max(min[a], origin[a] + index[a] * step[a]))
        const hi = vec((a) => Math.min(max[a], origin[a] + (index[a] + 1) * step[a]))
        if (axes.some((a) => lo[a] >= hi[a])) continue
        const amount =
          read(
            grid,
            vec((a) => (lo[a] + hi[a]) / 2),
          ) *
          (hi[0] - lo[0]) *
          (hi[1] - lo[1]) *
          (hi[2] - lo[2])
        value += amount
        magnitude += Math.abs(amount)
        cells++
      }
  if (!Number.isFinite(value) || !Number.isFinite(magnitude)) throw RangeError('field.nonFinite')
  return {
    value,
    unit: grid.unit + '*m^3',
    roundoffEstimate: Number.EPSILON * (16 + cells) * magnitude,
    cells,
  }
}
/** Blend matching scalar grids point by point. */
function blend(a: VolumeField, b: VolumeField, t: number) {
  if (!(t >= 0 && t <= 1)) throw RangeError('field.blend')
  vector(a, b, b)
  return scalar({ ...a, values: a.values.map((x, i) => x + (b.values[i] - x) * t) })
}
/** Query a sphere or prepare a closed, oriented triangle mesh with explicit interior sign. */
function signedDistance(p: Vec3, center: Vec3, radius: number): number
function signedDistance(mesh: TriangleSurface, sign: InsideSign): DistanceSurface
function signedDistance(a: Vec3 | TriangleSurface, b: Vec3 | InsideSign, r?: number) {
  if ('corners' in a && typeof b === 'string') return prepareSurface(a, b)
  if ('corners' in a || typeof b === 'string' || r === undefined || !(r > 0 && Number.isFinite(r)))
    throw RangeError('field.radius')
  return distance(a, b) - r
}
type MappedBase = Readonly<{ kind: 'mapped'; space: string; unit: string; map: FrameMap; inverse: Mat4 }>
export type MappedScalar = MappedBase & Readonly<{ role: 'scalar'; source: VolumeField }>
export type ValueRole = 'vector' | 'point' | 'normal' | 'gradient'
export type MappedFlow = MappedBase & Readonly<{ role: ValueRole; source: Flow }>
/** Map destination points into the source lattice and transform returned values by their geometric role. */
function transform(f: VolumeField, offset: Vec3, scale: Vec3): VolumeField
function transform(map: FrameMap, f: VolumeField | MappedScalar): MappedScalar
function transform(map: FrameMap, f: MappedFlow): MappedFlow
function transform(map: FrameMap, f: Flow, role: ValueRole): MappedFlow
function transform(map: FrameMap, f: DistanceSurface): DistanceSurface
function transform(
  a: VolumeField | FrameMap,
  b: Vec3 | VolumeField | Flow | DistanceSurface | MappedScalar | MappedFlow,
  c?: Vec3 | ValueRole,
): VolumeField | MappedScalar | MappedFlow | DistanceSurface {
  if ('origin' in a) {
    if (!Array.isArray(c)) throw RangeError('field.scale')
    return scalar({
      ...a,
      origin: vec((i) => a.origin[i] * c[i] + (b as Vec3)[i]),
      step: vec((i) => a.step[i] * c[i]),
    })
  }
  if ('kind' in b && b.kind === 'mapped') {
    const composed = frame.compose(a, b.map)
    if (c !== undefined) throw RangeError('field.role')
    return b.role === 'scalar' ? transform(composed, b.source) : transform(composed, b.source, b.role)
  }
  const inverse = frame.inverse(a),
    matrix = Object.freeze([...a.matrix])
  const base = 'space' in b ? b : (b as Flow)[0]
  if (a.from.id !== base.space || a.from.unit !== 'm' || a.to.unit !== 'm')
    throw RangeError('field.frame')
  if ('corners' in b)
    return prepareSurface(
      {
        positions: b.positions.map((p) => affine.applyPoint(matrix, p as Vec3)),
        corners: b.corners,
        space: a.to.id,
      },
      b.sign,
    )
  const common = {
    kind: 'mapped' as const,
    space: a.to.id,
    unit: base.unit,
    map: Object.freeze({ from: Object.freeze({ ...a.from }), to: Object.freeze({ ...a.to }), matrix }),
    inverse: Object.freeze(inverse.matrix),
  }
  if ('origin' in b) {
    if (c !== undefined) throw RangeError('field.role')
    return Object.freeze({ ...common, source: scalar(b), role: 'scalar' as const })
  }
  if (typeof c !== 'string' || !['vector', 'point', 'normal', 'gradient'].includes(c))
    throw RangeError('field.role')
  const flow = b as Flow
  return Object.freeze({
    ...common,
    source: vector(scalar(flow[0]), scalar(flow[1]), scalar(flow[2])),
    role: c,
  })
}
function covector(inv: Mat4, v: Vec3) {
  return vec((i) => inv[i * 4] * v[0] + inv[i * 4 + 1] * v[1] + inv[i * 4 + 2] * v[2])
}
/** Sample finite grid values, transformed vector fields or exact triangle distances. */
function sample(f: VolumeField | MappedScalar | DistanceSurface, p: Vec3, at?: number): number
function sample(f: Flow | MappedFlow, p: Vec3, at?: number): Vec3
function sample(
  f: VolumeField | MappedScalar | DistanceSurface | Flow | MappedFlow,
  p: Vec3,
  at?: number,
): number | Vec3 {
  if ('kind' in f) {
    if (f.kind === 'signedDistance') return surfaceDistance(f, p, f.sign)
    const q = affine.applyPoint(f.inverse, p)
    if (f.role === 'scalar') return sample(f.source, q, at)
    const v = sample(f.source, q, at)
    if (f.role === 'point') return affine.applyPoint(f.map.matrix, v)
    if (f.role === 'normal') return affine.applyNormal(f.map.matrix, v)
    if (f.role === 'gradient') return covector(f.inverse, v)
    return affine.applyVector(f.map.matrix, v)
  }
  if ('origin' in f) {
    validateTime(f, at)
    return read(f, p)
  }
  vector(...f)
  return vec((i) => sample(f[i], p, at))
}
/** Differentiate in physical coordinates, including unnormalized inverse-transpose mapping. */
function gradient(f: VolumeField | MappedScalar, p: Vec3): Vec3 {
  if ('kind' in f) return covector(f.inverse, gradient(f.source, affine.applyPoint(f.inverse, p)))
  return vec((i) => read(f, p, i))
}
// Column j of the transformed Jacobian is A J A^-1 e_j. Translation is constant.
function jacobian(f: Flow | MappedFlow, p: Vec3) {
  if (!('kind' in f)) {
    vector(...f)
    return axes.map((j) => vec((i) => read(f[i], p, j)))
  }
  const local = affine.applyPoint(f.inverse, p)
  const rows = f.source.map((c) => gradient(c, local))
  const dot = (a: Vec3, b: Vec3) => a.reduce((sum, v, i) => sum + v * b[i], 0)
  return axes.map((j) => {
    const input = vec((i) => f.inverse[4 * j + i]),
      d = vec((i) => dot(rows[i], input))
    if (f.role === 'gradient') return covector(f.inverse, d)
    if (f.role === 'normal') {
      const raw = covector(f.inverse, sample(f.source, local)),
        len = Math.hypot(...raw)
      const n = vec((i) => raw[i] / len),
        v = covector(f.inverse, d)
      return vec((i) => (v[i] - dot(n, v) * n[i]) / len)
    }
    return affine.applyVector(f.map.matrix, d)
  })
}
/** Trilinear scalar grids and vector calculus in physical coordinates, X varying fastest. */
export const field = {
  /** Validate and detach a trilinear scalar grid with positive spacing. */
  scalar,
  /** Combine three components on a shared lattice, revision, clock and unit. */
  vector,
  /** Measure the Euclidean distance between two positions in one frame. */
  distance,
  /** Return the displacement from the centre, including zero at the centre. */
  radial,
  /** Mix matching scalar grids with a weight in the unit interval. */
  blend,
  /** Move a point or backtrace a scalar grid through metre-per-second velocities. */
  advect,
  /** Sample a seeded lattice in world coordinates. Adjacent grids share their boundary samples. */
  noise(grid: VolumeField, seed: number, scale: number, at = 0) {
    if (
      !Number.isSafeInteger(seed) ||
      !(scale > 0 && Number.isFinite(scale)) ||
      !Number.isSafeInteger(at)
    )
      throw RangeError('field.noise')
    const { size, origin, step } = scalar(grid)
    const values = grid.values.map((_, index) => {
      const p = vec(
        (i) =>
          (origin[i] + (Math.floor(index / [1, size[0], size[0] * size[1]][i]) % size[i]) * step[i]) /
          scale,
      )
      const base = vec((i) => Math.floor(p[i]))
      let value = 0
      for (let c = 0; c < 8; c++) {
        let hash = Math.imul(seed, 1664525) ^ at,
          weight = 1
        for (const i of axes) {
          const upper = (c >> i) & 1
          hash = Math.imul(hash ^ (base[i] + upper), 0x85ebca6b)
          const f = p[i] - base[i],
            s = f * f * (3 - 2 * f)
          weight *= upper ? s : 1 - s
        }
        hash = Math.imul(hash ^ (hash >>> 16), 0xc2b2ae35)
        value += weight * ((hash ^ (hash >>> 16)) / 2147483648)
      }
      return value
    })
    return scalar({ ...grid, values })
  },
  /** Replace all grid samples by a constant. */
  constant: (grid: VolumeField, value: number) =>
    scalar({ ...grid, values: grid.values.map(() => value) }),
  /** Sample a scalar, vector or prepared distance surface in its declared space. */
  sample,
  /** Differentiate trilinear interpolation in the destination coordinate frame. */
  gradient,
  /** Sum the diagonal components of the spatial velocity derivative. */
  divergence: (f: Flow | MappedFlow, p: Vec3) => {
    const columns = jacobian(f, p)
    return axes.reduce<number>((s, i) => s + columns[i][i], 0)
  },
  /** Compute the right-handed curl after transforming coordinates and vector roles. */
  curl: (f: Flow | MappedFlow, p: Vec3) => {
    const columns = jacobian(f, p)
    return vec((i) => columns[(i + 1) % 3][(i + 2) % 3] - columns[(i + 2) % 3][(i + 1) % 3])
  },
  /** Query sphere distance or prepare a closed triangle surface using an explicit sign convention. */
  signedDistance,
  /** Scale a nonzero direction to the requested strength. */
  directional: (direction: Vec3, strength: number) =>
    vec((i) => (strength * direction[i]) / Math.hypot(...direction)),
  /** Return the rotational velocity about an axis through the origin. */
  vortex: (p: Vec3, axis: Vec3, core?: number) => {
    if (core !== undefined && !(core > 0 && Number.isFinite(core))) throw RangeError('field.core')
    const speed = Math.hypot(...axis)
    if (!(speed > 0)) throw RangeError('field.axis')
    const spin = vec((i) => axis[(i + 1) % 3] * p[(i + 2) % 3] - axis[(i + 2) % 3] * p[(i + 1) % 3])
    const radius = Math.hypot(...spin) / speed
    return core === undefined || radius <= core ? spin : vec((i) => spin[i] * (core / radius) ** 2)
  },
  /** Reduce influence linearly to zero at a positive radius. */
  falloff: (d: number, r: number) => {
    if (!(r > 0 && Number.isFinite(r) && Number.isFinite(d))) throw RangeError('field.radius')
    return 1 - Math.min(1, Math.max(0, d / r))
  },
  /** Multiply by a scalar mask on the same lattice. */
  mask: (f: VolumeField, mask: VolumeField) => {
    if (!['ratio', '1'].includes(mask.unit) || !mask.values.every((v) => v >= 0 && v <= 1))
      throw RangeError('field.mask')
    vector(f, { ...mask, unit: f.unit }, f)
    return scalar({ ...f, values: f.values.map((x, i) => x * mask.values[i]) })
  },
  /** Sample a scalar grid after applying a local displacement. */
  warp: (f: VolumeField, p: Vec3, offset: Vec3 | Flow) => {
    if (typeof offset[0] === 'number')
      return read(
        f,
        vec((i) => p[i] + (offset as Vec3)[i]),
      )
    const flow = offset as Flow
    vector(...flow)
    if (flow[0].unit !== 'm') throw RangeError('field.displacement')
    vector(f, { ...flow[0], unit: f.unit }, f)
    return read(
      f,
      vec((i) => p[i] + read(flow[i], p)),
    )
  },
  /** Reposition a grid or inverse-map affine samples with point, vector, gradient or normal semantics. */
  transform,
  /** Integrate a scalar volume over a box or follow a point through a velocity field. */
  integrate,
}
