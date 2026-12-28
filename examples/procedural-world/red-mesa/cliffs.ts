import { latticeRandom } from '@everlight/rendering/features'
import type { Mesh, Vec3 } from '@everlight/rendering/host'
import type { Landscape } from '@everlight/procedural-world/terrain'
import type { Batch } from './paving'

// Talus fan, soft red beds, two more resistant ledges and a pale limestone cap.
// Each triple specifies height fraction, radial extent and solar reflectance ratio.
const beds = [
  [0, 1.37, 0.66],
  [0.19, 1.2, 0.85],
  [0.265, 1.145, 0.91],
  [0.3, 1.133, 0.6],
  [0.34, 1.134, 0.92],
  [0.35, 1.105, 1.18],
  [0.405, 1.062, 0.66],
  [0.5, 1.045, 0.77],
  [0.515, 1.041, 0.56],
  [0.553, 1.043, 0.85],
  [0.56, 1.035, 1.06],
  [0.603, 1.03, 0.65],
  [0.758, 1.008, 0.93],
  [0.777, 1.006, 0.74],
  [0.791, 1.013, 1.13],
  [0.818, 1.002, 0.89],
  [0.923, 0.991, 0.78],
  [0.932, 0.979, 0.52],
  [0.952, 0.989, 0.94],
  [0.987, 0.986, 1.25],
  [1, 0.967, 1.32],
  [1.015, 0.83, 1.09],
]
const cache = new WeakMap<Landscape['land'], Batch>()
type Vertex = { p: Vec3; light: number }
const radial = (x: number, z: number) => (x ** 4 + z ** 4) ** -0.25

// Relief islands grow from the same strata as the heightfield. A radial
// joint follows each sedimentary bed so fractures run across colour bands.
function formation(
  land: Landscape['land'],
  slot: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  top: number,
): Mesh {
  const seed = land.strata.seed
  const thickness = Math.max(25, land.strata.layersM[Math.floor(land.strata.layersM.length / 2)])
  const count = 176
  const rings: Vertex[][] = []
  for (let i = 0; i < count; i++) {
    const angle = (i * 2 * Math.PI) / count
    const dx = Math.cos(angle),
      dz = Math.sin(angle)
    const [breakage, coating, salt] = latticeRandom(slot, i, 0, seed)
    const [block, split] = latticeRandom(slot, Math.floor(i / 5), 1, seed)
    const joint = breakage < 0.19 ? 0.06 + 0.068 * salt : 0
    const width =
      radial(dx, dz) *
      (1 +
        0.074 * Math.sin(7 * angle + slot) +
        0.057 * Math.cos(4 * angle - slot) +
        0.056 * (block - 0.5) -
        joint +
        0.03 * salt)
    const head = top + 7 * Math.sin(3 * angle + slot) + 6 * split - 52 * joint
    const foot = Math.min(
      head - 50,
      land.original(cx + rx * dx * width * 1.37, cz + rz * dz * width * 1.37) - 16,
    )
    const base = Math.min(foot, top - thickness)
    const column: Vertex[] = []
    for (const [j, [height, extent, shade]] of beds.entries()) {
      const [chip, fleck, rust] = latticeRandom(slot, i, j + 2, seed)
      const q = width * extent + 0.009 * (chip - 0.5)
      // The first ring is buried. Above the apron the beds run across
      // adjacent buttresses independently of the height of loose debris.
      const y = j === 0 ? base : Math.min(base + (head - base) * height, head - (1 - height) * thickness)
      const py = j < 6 ? y : y + (top - thickness * (1 - height) - y) * Math.min(0.86, (j - 5) * 0.17)
      column.push({
        p: [rx * dx * q, py + (fleck - 0.5) * 1.2, rz * dz * q],
        light: shade * (0.68 + 0.32 * coating + 0.14 * block + 0.15 * rust - 2.75 * joint),
      })
    }
    rings.push(column)
  }
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  function face(a: Vertex, b: Vertex, c: Vertex, d?: Vertex) {
    const u = b.p.map((v, k) => v - a.p[k]),
      v = (d ?? c).p.map((v, k) => v - a.p[k])
    const x = u[1] * v[2] - u[2] * v[1],
      y = u[2] * v[0] - u[0] * v[2],
      z = u[0] * v[1] - u[1] * v[0],
      n = Math.hypot(x, y, z)
    const offset = positions.length / 3
    for (const { p, light } of d ? [a, b, c, d] : [a, b, c]) {
      positions.push(...p)
      normals.push(x / n, y / n, z / n)
      colors.push(0.38 * light, 0.116 * light ** 1.55, 0.052 * light ** 1.85, 1)
    }
    indices.push(offset, offset + 1, offset + 2)
    if (d) indices.push(offset, offset + 2, offset + 3)
  }
  const peak: Vertex = { p: [0, top + 4, 0], light: 1.03 }
  for (let i = 0; i < count; i++) {
    const a = rings[i],
      b = rings[(i + 1) % count]
    for (let k = 1; k < beds.length; k++) face(a[k - 1], a[k], b[k], b[k - 1])
    face(a.at(-1)!, peak, b.at(-1)!)
  }
  return {
    id: 'outcrop_' + slot,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  }
}

export function cliffs({ land }: Landscape): Batch {
  const cached = cache.get(land)
  if (cached) return cached
  const {
    centerXZ: [x],
    mesaXZ: [mx, mz],
    layersM,
  } = land.strata
  const span = x - mx,
    cap = layersM.at(-1)!
  if (Math.abs(span) < 1) return { meshes: [], textures: [], instances: [], surfaces: [] }
  const ledges = [
    [0.73, 0.25, 0.195, 0.29, 1.04],
    [0.69, -0.19, 0.183, 0.235, 0.91],
    [0.77, -0.71, 0.192, 0.34, 0.69],
    [0.75, -1.23, 0.206, 0.23, 0.92],
    [-0.7, -0.57, 0.2, 0.3, 0.78],
    [-0.735, -1.13, 0.194, 0.31, 1.09],
  ]
  const instances = ledges.map(([u, v], i) => ({
    id: 'outcrop_' + i,
    mesh: 'outcrop_' + i,
    surface: 'sandstone',
    position: [x - u * span, 0, mz + v * span] as Vec3,
    castShadow: false,
  }))
  const meshes = ledges.map(([u, v, rx, rz, h], i) => {
    const cx = x - u * span,
      cz = mz + v * span
    return formation(land, i, cx, cz, rx * span, rz * span, cap * h)
  })
  const batch: Batch = {
    instances,
    meshes,
    textures: [],
    surfaces: [{ id: 'sandstone', program: 'standard', metallic: 0, roughness: 0.96 }],
  }
  cache.set(land, batch)
  return batch
}
