import { rotate, type Vec3, type Camera } from '@everlight/rendering/host'
import { placement, valleyPolicy } from './input'
import { models } from './directory'

export type ReferenceInput = Readonly<{
  camera: Camera
  size: readonly [number, number]
  /** Top-left native pixel coordinates, half-open. */
  window: Readonly<{ x: number; y: number; width: number; height: number }>
  removed?: number | null
  /** Optional closed population for unit comparisons. Omit to inspect the whole valley. */
  ids?: readonly number[]
}>
type Ownership = { id: number; coverage: number; depth: number }
type Pixel = { id: number | null; depth: number | null; coverage: number; owners: Ownership[] }

/** Independent double-precision raster of opaque source placements. Neither
 * selected LOD nor depth, masks, terrain or lighting from the candidate are inputs.
 * z is positive camera-forward distance (metres), -1 in sample IDs is sky. */
export function valleyReference(input: ReferenceInput, side: 8 | 16 | 32 = 8) {
  const {
    camera,
    size: [w, h],
    window: { x, y, width, height },
  } = input
  if (
    ![x, y, w, h, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    width < 1 ||
    height < 1 ||
    width > 64 ||
    height > 64 ||
    x + width > w ||
    y + height > h ||
    ![8, 16, 32].includes(side) ||
    !camera.position.every(Number.isFinite) ||
    !Number.isFinite(camera.near) ||
    !(Math.abs(Math.hypot(...camera.rotation) - 1) < 1e-6) ||
    !(camera.near > 0 && camera.fov > 0 && camera.fov < Math.PI)
  )
    throw RangeError('Invalid source window')
  const f = h / (2 * Math.tan(camera.fov / 2))
  const stride = side * width,
    rows = side * height
  const depth = new Float64Array(stride * rows).fill(Infinity)
  const owner = new Int32Array(depth.length).fill(-1)
  const {
    position: [cx, cy, cz],
    rotation: [qx, qy, qz, qw],
    near,
  } = camera
  const view = (a: number, b: number, c: number): Vec3 => {
    const [u, v, d] = rotate([-qx, -qy, -qz, qw], [a - cx, b - cy, c - cz])
    return [u, v, -d]
  }
  const left = (x - w / 2) / f,
    right = (x + width - w / 2) / f,
    top = (h / 2 - y) / f,
    bottom = (h / 2 - y - height) / f
  const pl = Math.hypot(1, left),
    pr = Math.hypot(1, right),
    pt = Math.hypot(1, top),
    pb = Math.hypot(1, bottom)
  const outside = ([u, v, d]: Vec3, r: number) =>
    d + r < near ||
    u < left * d - r * pl ||
    u > right * d + r * pr ||
    v < bottom * d - r * pb ||
    v > top * d + r * pt
  const project = ([u, v, d]: Vec3): Vec3 => [
    (w / 2 - x + (f * u) / d) * side - 0.5,
    (h / 2 - y - (f * v) / d) * side - 0.5,
    1 / d,
  ]
  function raster(id: number, a: Vec3, b: Vec3, c: Vec3) {
    const [ax, ay, az] = project(a),
      [bx, by, bz] = project(b),
      [dx, dy, dz] = project(c)
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, dx))),
      x1 = Math.min(stride - 1, Math.floor(Math.max(ax, bx, dx)))
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, dy))),
      y1 = Math.min(rows - 1, Math.floor(Math.max(ay, by, dy)))
    const det = (by - dy) * (ax - dx) + (dx - bx) * (ay - dy)
    if (!det || x0 > x1 || y0 > y1) return
    for (let j = y0; j <= y1; j++)
      for (let i = x0; i <= x1; i++) {
        const u = ((by - dy) * (i - dx) + (dx - bx) * (j - dy)) / det
        const v = ((dy - ay) * (i - dx) + (ax - dx) * (j - dy)) / det
        const t = 1 - u - v
        if (Math.min(u, v, t) < -1e-12) continue
        const z = 1 / (u * az + v * bz + t * dz),
          k = j * stride + i
        if (z < depth[k] || (z === depth[k] && id < owner[k])) {
          depth[k] = z
          owner[k] = id
        }
      }
  }
  function triangle(id: number, a: Vec3, b: Vec3, c: Vec3) {
    if (Math.min(a[2], b[2], c[2]) >= near) return raster(id, a, b, c)
    if (Math.max(a[2], b[2], c[2]) < near) return
    let previous = c
    const clipped: Vec3[] = []
    for (const current of [a, b, c]) {
      if (current[2] >= near !== previous[2] >= near) {
        const t = (near - previous[2]) / (current[2] - previous[2])
        clipped.push([
          previous[0] + (current[0] - previous[0]) * t,
          previous[1] + (current[1] - previous[1]) * t,
          near,
        ])
      }
      if (current[2] >= near) clipped.push(current)
      previous = current
    }
    for (let i = 2; i < clipped.length; i++) raster(id, clipped[0], clipped[i - 1], clipped[i])
  }
  const meshes = models()
  function draw(id: number) {
    if (input.removed === id) return
    const p = placement(id)
    if (outside(view(p.x, p.y, p.z), p.radius)) return
    const { positions, indices } = meshes[p.species]
    const vs: Vec3[] = []
    for (let i = 0; i < positions.length; i += 3)
      vs.push(
        view(
          p.x + p.radius * positions[i],
          p.y + p.radius * positions[i + 1],
          p.z + p.radius * positions[i + 2],
        ),
      )
    for (let i = 0; i < indices.length; i += 3)
      triangle(id, vs[indices[i]], vs[indices[i + 1]], vs[indices[i + 2]])
  }
  if (input.ids) for (const id of input.ids) draw(id)
  else {
    // Exhaustively enumerate source cells. The analytic height bound is the
    // sum of the three wave amplitudes. The largest source radius is 3 m.
    const { side: count, cell, perCell } = valleyPolicy
    const r = Math.hypot(cell / 2, cell / 2, 53 + 92 + 4) + 3
    const cells: { first: number; minZ: number }[] = []
    for (let j = 0; j < count; j++)
      for (let i = 0; i < count; i++) {
        const center = view((i + 0.5 - count / 2) * cell, 0, (j + 0.5 - count / 2) * cell)
        if (!outside(center, r)) cells.push({ first: (j * count + i) * perCell, minZ: center[2] - r })
      }
    cells.sort((a, b) => a.minZ - b.minZ)
    let farthest = Infinity
    for (let k = 0; k < cells.length; k++) {
      const { first, minZ } = cells[k]
      if (k % 64 === 0 && minZ > near) {
        farthest = 0
        for (const d of depth) {
          farthest = Math.max(farthest, d)
          if (d === Infinity) break
        }
      }
      if (farthest < minZ) break
      for (let i = first; i < first + perCell; i++) draw(i)
    }
  }
  const pixels: Pixel[] = []
  const samples = side * side
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const counts = new Map<number, Ownership>()
      let coverage = 0
      for (let b = 0; b < side; b++)
        for (let a = 0; a < side; a++) {
          const at = (j * side + b) * stride + i * side + a
          const id = owner[at]
          if (id < 0) continue
          const row = counts.get(id) ?? { id, depth: Infinity, coverage: 0 }
          row.depth = Math.min(row.depth, depth[at])
          row.coverage += 1 / samples
          counts.set(id, row)
          coverage += 1 / samples
        }
      const owners = [...counts.values()].sort((a, b) => a.depth - b.depth || a.id - b.id)
      pixels.push({ id: owners[0]?.id ?? null, depth: owners[0]?.depth ?? null, coverage, owners })
    }
  return { owner, depth, pixels, stride, samples }
}

/** Require every original's surface fraction and the sky fraction to settle.
 * Failure to converge is recorded, never implicitly converted into a baseline. */
export function convergeReference(input: ReferenceInput) {
  let result = valleyReference(input)
  const comparisons: { samples: number; maxCoverageDelta: number }[] = []
  for (const n of [16, 32] as const) {
    const next = valleyReference(input, n)
    let delta = 0
    for (const [i, a] of result.pixels.entries()) {
      const b = next.pixels[i]
      delta = Math.max(delta, Math.abs(a.coverage - b.coverage))
      const values = new Map(a.owners.map((s) => [s.id, s.coverage]))
      for (const s of b.owners) values.set(s.id, (values.get(s.id) ?? 0) - s.coverage)
      for (const d of values.values()) delta = Math.max(delta, Math.abs(d))
    }
    comparisons.push({ samples: next.samples, maxCoverageDelta: delta })
    result = next
    if (delta <= 0.02 / 4) return { result, comparisons, converged: true }
  }
  return { result, comparisons, converged: false }
}
