/** Providers for native geometry, field and point sources. Rendering remains downstream. */
import {
  geometry,
  type GeometryInput,
  type Vector,
  cross,
  dot,
  sub,
  mul,
  unit,
  vector,
} from '../../geometry/index.js'
import * as op from '../../operation/index.js'
import type { Vec3 } from '../../spatial/index.js'
import { field, type Flow } from '../../field/volume.js'
import { grid, reject } from './source.js'
import { moments, pairs } from '../math/moments.js'
import { central } from '../math/neighborhood.js'
import { createFourier } from '../math/fourier.js'

function run<T>(expr: op.Operation<T>) {
  const plan = op.compile(expr)
  if (!plan.ok) reject('declaration')
  const out = op.execute(plan.value, {})
  if (!out.ok) reject('geometry')
  return out.value
}
/** Bidirectional nearest sample distances. This is not a bound on unsampled surface points. */
export function pointDistance(a: readonly Vector[], b: readonly Vector[]) {
  if (!a.length || !b.length || !a[0].length) reject('pointSet')
  const dimensions = a[0].length
  for (const set of [a, b]) for (const p of set) vector(p, dimensions)
  function one(source: readonly Vector[], target: readonly Vector[]) {
    let sum = 0,
      max = 0
    for (const p of source) {
      let nearest = Infinity
      for (const q of target) nearest = Math.min(nearest, Math.hypot(...sub(p, q)))
      sum += nearest
      max = Math.max(max, nearest)
    }
    return { mean: sum / source.length, max }
  }
  const from = one(a, b),
    to = one(b, a)
  return { from, to, chamfer: (from.mean + to.mean) / 2, hausdorff: Math.max(from.max, to.max) }
}
type Sightline = Readonly<{ origin: Vector; direction: Vector; occluded?: boolean }>
export function surface(
  source: GeometryInput,
  options: {
    unit: 'm' | 'cm'
    rays?: readonly Sightline[]
    mirror?: { normal: Vector; offset: number }
  },
) {
  if (!['m', 'cm'].includes(options.unit)) reject('unit')
  const mesh = geometry.create(source)
  const validity = run(op.geometry.validate(mesh))
  if (!validity.valid) reject('geometry', validity.code ?? 'invalid')
  const { area, centroid } = run(
    op.fields({ area: op.geometry.area(mesh), centroid: op.geometry.centroid(mesh) }),
  )
  const volume = validity.closed ? run(op.geometry.volume(mesh)) : null
  const normals = mesh.faceKeys.map((_, i) => {
    const { u, v } = geometry.triangle(mesh, i)
    const n = cross(u, v)
    return { normal: unit(n), area: Math.hypot(...n) / 2 }
  })
  const edges = new Map<string, { normal: Vector; length: number }>()
  let angleIntegral = 0
  for (let i = 0; i < normals.length; i++)
    for (let d = 0; d < 3; d++) {
      const a = mesh.corners[3 * i + d],
        b = mesh.corners[3 * i + ((d + 1) % 3)]
      const key = Math.min(a, b) + '/' + Math.max(a, b),
        other = edges.get(key)
      if (other)
        angleIntegral +=
          Math.acos(Math.max(-1, Math.min(1, dot(normals[i].normal, other.normal)))) * other.length
      else
        edges.set(key, {
          normal: normals[i].normal,
          length: Math.hypot(...sub(mesh.positions[a], mesh.positions[b])),
        })
    }
  const rays = options.rays?.map(({ origin, direction, occluded }) => {
    const d = unit(vector(direction)),
      p = vector(origin)
    const a = geometry.raycast(p, d, mesh),
      b = geometry.raycast(p, mul(d, -1), mesh)
    const confirmed = !!(
      a &&
      b &&
      validity.closed &&
      !occluded &&
      dot(a.normal, d) > 0 &&
      dot(b.normal, d) < 0
    )
    return {
      silhouette: occluded ? null : !!a,
      thickness: confirmed ? a!.distance + b!.distance : null,
      status: confirmed ? 'measured' : 'need',
    }
  })
  const mirror = options.mirror
  const symmetry = mirror
    ? pointDistance(
        mesh.positions,
        mesh.positions.map((p) => {
          const d = unit(vector(mirror.normal))
          return sub(p, mul(d, 2 * (dot(p, d) - mirror.offset)))
        }),
      )
    : null
  return {
    area,
    volume,
    centroid,
    normals,
    meanAbsoluteDihedralCurvature: angleIntegral / (2 * area),
    rays,
    symmetry,
    complexity: { triangles: mesh.faceKeys.length, edges: edges.size },
    unit: options.unit,
    space: mesh.space,
    revision: mesh.revision,
  }
}
export function particles(positions: ArrayLike<number>, masses?: ArrayLike<number>) {
  const n = positions.length / 3
  if (!n || !Number.isSafeInteger(n) || (masses && masses.length !== n)) reject('particle.shape')
  const weights = masses ? Float64Array.from(masses) : new Float64Array(n).fill(1)
  const channels = [0, 1, 2].map((i) => Float64Array.from({ length: n }, (_, j) => positions[3 * j + i]))
  const center = channels.map((values) => moments({ width: n, height: 1, values, weight: weights }).mean)
  const coordinate = (axis: 0 | 1 | 2) =>
    grid({
      width: n,
      height: 1,
      values: channels[axis],
      weights,
      measure: masses ? 'mass' : 'count',
      role: 'position.' + 'xyz'[axis],
      unit: 'm',
      quantity: 'length',
      axisUnit: 'index',
      sample: 'node',
    })
  return { center, coordinate, count: n }
}
/** Centered differences require six measured neighbors and the center, in one field revision. */
export function vectorSample(flow: Flow, index: Vec3, mask?: ArrayLike<number>, at?: number) {
  const [x, y, z] = field.vector(...flow)
  const { size, origin, step, values } = x
  if (mask && mask.length !== values.length) reject('mask')
  if (index.some((v, i) => !Number.isInteger(v) || v < 0 || v >= size[i])) reject('index')
  const center = index[0] + size[0] * (index[1] + size[1] * index[2]),
    strides = [1, size[0], size[0] * size[1]]
  if (
    index.some((v, i) => v === 0 || v === size[i] - 1) ||
    (mask &&
      (mask[center] !== 1 || strides.some((s) => mask[center - s] !== 1 || mask[center + s] !== 1)))
  )
    return null
  const p: Vec3 = [
    origin[0] + index[0] * step[0],
    origin[1] + index[1] * step[1],
    origin[2] + index[2] * step[2],
  ]
  const velocity = field.sample(flow, p, at)
  const jacobian = [x, y, z].map((f) =>
    strides.map((s, i) => central(f.values[center - s], f.values[center + s], step[i])),
  )
  const [u, v, w] = jacobian
  return {
    velocity,
    jacobian,
    divergence: u[0] + v[1] + w[2],
    curl: [w[1] - v[2], u[2] - w[0], v[0] - u[1]],
    unit: x.unit + '/m',
  }
}
/** Separable power over the full 3D field. Preserve all three signed frequency axes. */
export function turbulence(flow: Flow, at?: number) {
  const [f] = field.vector(...flow)
  field.sample(flow, f.origin, at)
  const [width, height, depth] = f.size,
    n = f.values.length,
    plane = width * height
  const xy = createFourier(width, height),
    z = createFourier(depth, 1)
  const modes = new Float64Array(n),
    data = new Float64Array(n * 2),
    line = new Float64Array(depth * 2)
  for (const component of flow) {
    const mean = moments({ width: n, height: 1, values: component.values }).mean!
    data.fill(0)
    for (let i = 0; i < n; i++) data[2 * i] = component.values[i] - mean
    for (let j = 0; j < depth; j++) xy.forward(data.subarray(2 * plane * j, 2 * plane * (j + 1)))
    for (let k = 0; k < plane; k++) {
      for (let j = 0; j < depth; j++) {
        const i = 2 * (k + j * plane)
        line[2 * j] = data[i]
        line[2 * j + 1] = data[i + 1]
      }
      z.forward(line)
      for (let j = 0; j < depth; j++)
        modes[k + j * plane] += (line[2 * j] ** 2 + line[2 * j + 1] ** 2) / (2 * n * n)
    }
  }
  modes[0] = 0
  return { modes, size: f.size, spacing: f.step, energy: modes.reduce((a, b) => a + b, 0) }
}
/** Ask for one finer result on the same authority revision when the bound straddles the target. */
type Estimate = { value: number; error: number; revision: number }
export function refine(initial: Estimate, minimum: number, finer: () => Estimate) {
  function judge(x: Estimate) {
    if (
      ![x.value, x.error, minimum].every(Number.isFinite) ||
      x.error < 0 ||
      x.revision !== initial.revision
    )
      reject('precision')
    return x.value - x.error >= minimum ? 'pass' : x.value + x.error < minimum ? 'fail' : null
  }
  const verdict = judge(initial)
  if (verdict) return { state: verdict, reads: 0 }
  const result = judge(finer())
  return result ? { state: result, reads: 1 } : { state: 'need', reason: 'precision', reads: 1 }
}
/** A measured, interior slice of a 3D velocity field. Derived samples carry the source's frame and clock. */
export function vectorSlice(flow: Flow, z: number, mask?: ArrayLike<number>, at?: number) {
  const {
    size: [width, height, depth],
    step,
    origin,
    space,
    unit,
    revision,
    clock,
    sampledAt,
  } = flow[0]
  if (!Number.isSafeInteger(z) || z < 0 || z >= depth) reject('index')
  const n = width * height,
    validity = new Uint8Array(n),
    vorticity = new Float64Array(n),
    divergence = new Float64Array(n)
  const sum = [0, 0, 0]
  let count = 0
  for (let j = 0; j < n; j++) {
    const point = vectorSample(flow, [j % width, Math.floor(j / width), z], mask, at)
    if (!point) continue
    validity[j] = 1
    vorticity[j] = Math.hypot(...point.curl)
    divergence[j] = point.divergence
    const speed = Math.hypot(...point.velocity)
    if (speed) {
      count++
      for (let i = 0; i < 3; i++) sum[i] += point.velocity[i] / speed
    }
  }
  const channel = (values: Float64Array, role: string) =>
    grid({
      values,
      width,
      height,
      validity,
      role,
      unit: unit + '/m',
      quantity: 'derivative',
      origin: [origin[0], origin[1]],
      step: [step[0], step[1]],
      frame: space,
      axes: ['x', 'y'],
      sample: 'node',
      evidence: 'derived',
      datum: 'z=' + String(origin[2] + z * step[2]) + ',t=' + String(at ?? sampledAt ?? 'static'),
      stamp: { commit: revision ?? 'static', clock: clock ?? 'static' },
    })
  return {
    divergence: channel(divergence, 'divergence'),
    vorticity: channel(vorticity, 'vorticity'),
    coherence: count ? Math.hypot(...sum) / count : null,
  }
}
/** Three rows of a rank-two tensor on one lattice in one frame. No implicit coordinate rotation. */
export function tensorSample(rows: readonly [Flow, Flow, Flow], position: Vec3, at?: number) {
  const base = rows[0][0]
  for (const row of rows) {
    field.vector(...row)
    field.vector(base, row[0], row[0])
  }
  const values = rows.map((row) => field.sample(row, position, at))
  const trace = values[0][0] + values[1][1] + values[2][2]
  const determinant = dot(values[0], cross(values[1], values[2]))
  return { values, trace, determinant, space: base.space, unit: base.unit }
}
/** Component covariance over shared samples. Both channels must have matching space, clock and revision. */
export function fieldInteraction(
  flow: Flow,
  left: 0 | 1 | 2,
  right: 0 | 1 | 2,
  mask?: ArrayLike<number>,
  at?: number,
) {
  const [base] = field.vector(...flow)
  field.sample(flow, base.origin, at)
  const shape = { width: base.values.length, height: 1, mask }
  return pairs({ ...shape, values: flow[left].values }, { ...shape, values: flow[right].values })
}
