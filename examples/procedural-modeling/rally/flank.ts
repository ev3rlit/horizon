import { sheetMesh } from '../../../packages/rendering/src/host'
import { type Car, type V, mix, transform, mm, Z } from './parts'
import { edgeFrame, rearShoulder } from './fender'
import { endRail } from './nose'

// Cubic strip between the quarter's last section and the actual edge of the
// front/rear pressings. Both stations are parametrised upwards from the sill.
export function corner(end: number, u: number, v: number): V {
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
  const peer = endRail(end, v, 0.9999)
  // The shoulder turns towards the deck lid and the headlight fillet.
  // A vanishing transverse handle would pinch the highlight at the corner.
  const span = finish[0] - start[0]
  const step =
    end < 0
      ? mix(span * 1.58, -51, crown)
      : 1.25 * span - 87 * Math.sin(Math.PI * Math.max(0, (t - 0.32) / 0.68)) ** 2
  const last = [
    step,
    (step * (finish[1] - peer[1])) / (finish[0] - peer[0]),
    (step * (finish[2] - peer[2])) / (finish[0] - peer[0]),
  ]
  if (end < 0) {
    const next = endRail(-1, v + 0.0001)
    const velocity = (-crown * 0.05) / 0.0001
    for (let i = 0; i < 3; i++) last[i] += velocity * (next[i] - finish[i])
    if (v === 1) return rearShoulder(u)
  }
  const at = (i: number) =>
    mix(start[i], finish[i], u * u * (3 - 2 * u)) + u * (1 - u) * ((1 - u) * first[i] - u * last[i])
  return [at(0), at(1), at(2)]
}
// The stamped panel has 72 vertical cuts and the wing has 16. Retain every
// station on both rails and triangulate the intervening strip once. Sampling
// a finer copy of the same cubic at the join would leave slits at its chords.
function cornerMesh(end: number, id: string) {
  const cols = 28,
    rows = 72,
    rail = 16
  const mesh = sheetMesh(id, {
    columns: cols - 1,
    rows,
    at: (u, v) => mm(corner(end, (1 + u * (cols - 1)) / cols, 0.25 + 0.75 * v)),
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
  return { id, positions, normals, uvs, indices: Uint32Array.from(indices) }
}
export function flank(car: Car) {
  for (const side of [-1, 1]) {
    const a = car.group(side < 0 ? 'Left' : 'Right', 'body', transform(Z, Z, [side, 1, 1]))
    for (const end of [-1, 1]) {
      const name = end === 1 ? 'Nose' : 'Tail'
      a.add(name, 'body', () => cornerMesh(end, name))
      a.surface(name + 'Sill', 'body', (u, v) => corner(end, u, 0.25 * v), 28, 24, end < 0)
    }
  }
}
