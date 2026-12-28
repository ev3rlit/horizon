import { Vector3 } from 'three'
import { sheetMesh } from '../../../packages/rendering/src/host'
import { type Car, type V, mix, transform, mm, Z } from './parts'
import { edgeFrame, rearShoulder } from './fender'
import { endRail } from './nose'

// Cubic strip between the quarter's last section and the actual edge of the
// front/rear pressings. Both stations are parametrised upwards from the sill.
function stampAxes(end: number, v: number) {
  // Match the cross-car samples on the 48-column deck, or the physical
  // differential on the lamp seat. Never cross a fold with a full cell.
  const ds = end < 0 ? 2 / 48 : 0.0001
  const dv = end < 0 && v > 0.25 && v < 0.75 ? 1 / 96 : 0.0001
  const sample = (t: number, s = 1) => new Vector3(...endRail(end, t, s))
  const along = sample(v + dv)
    .sub(sample(v - dv))
    .multiplyScalar(0.5 / dv)
  const across = sample(v, 1 - ds).sub(sample(v, 1 + ds))
  return { along, across }
}
function loft(end: number, u: number, v: number): V {
  const sill = v < 0.25
  const t = sill ? 0 : (v - 0.25) / 0.75
  const { origin, follow } = edgeFrame(end, false, t)
  const [a, b, c] = origin
  const h = sill ? 4 * v : 1
  const start: V = [a - 16 * (1 - h) - 24 * (1 - h) ** 2, mix(212, b, h), c]
  const finish = endRail(end, v)
  const length = (finish[2] - c) * 1.18
  const crown = t ** 6
  const rate = end > 0 ? 0.116768 : 0.129152
  const depth = end < 0 ? mix(length, -360, crown) : length
  const first = [...follow(0, -depth * end * rate * t, depth)]
  if (sill) first[0] += (finish[0] - a) * (1 - h) ** 2
  // Use the transverse tangent of the actual stamping (including its rake).
  const { along, across } = stampAxes(end, v)
  // The shoulder turns towards the deck lid and the headlight fillet.
  // A vanishing transverse handle would pinch the highlight at the corner.
  const span = finish[0] - start[0]
  const step =
    end < 0
      ? mix(span * 1.58, -51, crown)
      : 1.25 * span - 87 * Math.sin(Math.PI * Math.max(0, (t - 0.32) / 0.68)) ** 2
  const last = across.multiplyScalar(step / across.x)
  if (end < 0) {
    last.addScaledVector(along, -0.05 * crown)
    if (v === 1) return rearShoulder(u)
  }
  const at = (i: number) =>
    mix(start[i], finish[i], u * u * (3 - 2 * u)) +
    u * (1 - u) * ((1 - u) * first[i] - u * last.getComponent(i))
  return [at(0), at(1), at(2)]
}
// The face and hood climb the same rail at different speeds. Blend their
// interior sections across the fold. The blend dies quadratically at both
// ends, preserving the source positions and transverse derivatives.
export function corner(end: number, u: number, v: number, width = 0.09): V {
  const w = width * (4 * u * (1 - u)) ** 2
  const d = v - 0.75
  if (Math.abs(d) >= w || u <= 0 || u >= 1) return loft(end, u, v)
  const t = (d + w) / (2 * w),
    h = 0.0001 * w
  const a = loft(end, u, 0.75 - w),
    b = loft(end, u, 0.75 + w)
  const prev = loft(end, u, 0.75 - w - h),
    next = loft(end, u, 0.75 + w + h)
  const f = (i: number) =>
    mix(a[i], b[i], t * t * (3 - 2 * t)) +
    ((t * (1 - t) * 2 * w) / h) * ((1 - t) * (a[i] - prev[i]) - t * (next[i] - b[i]))
  return [f(0), f(1), f(2)]
}
// The stamped panel has 72 vertical cuts and the wing has 16. Retain every
// station on both rails and triangulate the intervening strip once. Sampling
// a finer copy of the same cubic at the join would leave slits at its chords.
export function cornerMesh(end: number, id: string, width = 0.09, cols = 28) {
  const rows = 72,
    rail = 16
  const mesh = sheetMesh(id, {
    columns: cols - 1,
    rows,
    at: (u, v) => mm(corner(end, (1 + u * (cols - 1)) / cols, 0.25 + 0.75 * v, width)),
    uv: (u, v) => [(1 + u * (cols - 1)) / cols, v],
  })
  const positions = new Float32Array(mesh.positions.length + 3 * (rail + 1))
  const normals = new Float32Array(positions.length)
  const uvs = new Float32Array((positions.length / 3) * 2)
  positions.set(mesh.positions)
  normals.set(mesh.normals)
  uvs.set(mesh.uvs!)
  const root = mesh.positions.length / 3
  for (let i = 0; i <= rail; i++) {
    const { origin, normal } = edgeFrame(end, false, i / rail)
    positions.set(mm(origin), 3 * (root + i))
    normals.set(normal, 3 * (root + i))
    uvs.set([0, i / rail], 2 * (root + i))
  }
  const indices = Array.from(mesh.indices)
  let i = 0,
    j = 0
  while (i < rail || j < rows) {
    if ((i + 0.5) / rail < (j + 0.5) / rows) {
      indices.push(root + i, root + i + 1, j * cols)
      i++
    } else {
      indices.push(root + i, (j + 1) * cols, j * cols)
      j++
    }
  }
  if (end < 0) {
    for (let k = 0; k < mesh.normals.length; k++) normals[k] *= -1
    for (let k = 0; k < indices.length; k += 3)
      [indices[k], indices[k + 1]] = [indices[k + 1], indices[k]]
  }
  // Differentiate the stamped rail itself at its corners. Its two adjacent
  // rows have unequal spacing, so a centred UV secant tilts the edge normal.
  for (let j = 0; j <= rows; j++) {
    const { along, across } = stampAxes(end, 0.25 + (0.75 * j) / rows)
    normals.set(along.cross(across).normalize().multiplyScalar(end).toArray(), 3 * ((j + 1) * cols - 1))
  }
  return { id, positions, normals, uvs, indices: Uint32Array.from(indices) }
}
export function flank(car: Car) {
  for (const side of [-1, 1]) {
    const a = car.group(side < 0 ? 'Left' : 'Right', 'body', transform(Z, Z, [side, 1, 1]))
    for (const end of [-1, 1]) {
      const name = end === 1 ? 'Nose' : 'Tail'
      a.add(name, 'body', () => cornerMesh(end, name, car.kit && end > 0 ? 0.07 : 0.09))
      a.surface(name + 'Sill', 'body', (u, v) => corner(end, u, 0.25 * v), 28, 24, end < 0)
    }
  }
}
