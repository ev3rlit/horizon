import { curve } from 'everlight-engine/curves'
import { blendHeight } from './stride'
import { time } from 'everlight-engine/time'
import {
  deriveTangents,
  rotate,
  sheetMesh,
  type Mesh,
  type Quaternion,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'

// Dorsal and ventral contours in the sagittal plane, plus half-width.
// The two authored sweeps stay independently editable in the assembly.
type Ring = readonly [number, number, number, number, number]
function section(m: Mesh, station: number, neck: boolean): Ring {
  const p = m.positions
  const row = m.indices[1]
  const i = 3 * row * Math.round((station / 11) * (p.length / (3 * row) - 1))
  const quarter = Math.round((row - 1) / 4)
  const sin = Math.sin((2 * Math.PI * quarter) / (row - 1))
  const y = p[i + 1],
    z = p[i + 2]
  const r = (p[i + 3 * quarter + (neck ? 2 : 1)] - (neck ? z : y)) / sin
  return neck ? [y, z + r, y, z - r, p[i]] : [y - r, z, y + r, z, p[i]]
}

// Turn the rings from the rump up into the neck. The short inside of
// the bend follows the spine while the outside rounds the whole breast.
function neckStations(barrel: Mesh, withers: Mesh): Ring[] {
  const upper = [6, 7, 8, 9, 10, 11].map((i) => section(withers, i, true))
  const dy = upper[0][0] - 1.26
  return [
    ...[11, 10, 9, 8, 7, 6].map((i) => section(barrel, i, false)),
    [1.13, -0.022, 0.633, -0.111, 0.241],
    [1.137, -0.087, 0.65, -0.251, 0.242],
    [1.148 + dy * 0.14, -0.134, 0.705, -0.369, 0.234],
    [1.165 + dy * 0.32, -0.168, 0.796, -0.442, 0.218],
    [1.19 + dy * 0.55, -0.196, 0.914, -0.478, 0.196],
    [1.222 + dy * 0.76, -0.227, 1.065 + dy * 0.22, -0.497, 0.16],
    ...upper,
  ]
}

export function mantle(barrel: Mesh, withers?: Mesh): Mesh {
  const stations = withers
    ? neckStations(barrel, withers)
    : Array.from({ length: 12 }, (_, i) => section(barrel, 11 - i, false))
  const path = stations[0].map((_, i) => curve.catmullRom(stations.map((r, x) => ({ x, y: r[i] }))))
  const detail = barrel.indices[1] > 40 ? 5 : 2
  const rows = (stations.length - 1) * detail
  const rings = Array.from({ length: rows + 1 }, (_, j) => path.map((c) => curve.sample(c, j / detail)))
  // The end stations are almost points. Close the caps with one shared
  // vertex each and wrap the azimuth so the skin has no open edges.
  const columns = 12 * detail
  const m = sheetMesh(barrel.id, {
    columns,
    rows,
    at(u, v) {
      const [a, b, c, d, w] = rings[time.clamp(Math.round(v * rows), 0, rows)]
      const angle = 2 * Math.PI * u
      const t = 0.5 + 0.5 * Math.sin(angle)
      return [w * Math.cos(angle), c + t * (a - c), d + t * (b - d)]
    },
  })
  const ids = new Uint32Array(m.positions.length / 3)
  const positions = new Float32Array(3 * (2 + columns * (rows - 1)))
  const normals = new Float32Array(positions.length)
  const uvs = new Float32Array((positions.length / 3) * 2)
  const last = positions.length / 3 - 1
  for (let i = 0; i < ids.length; i++) {
    const j = Math.floor(i / (columns + 1)),
      k = i % (columns + 1)
    const id = (ids[i] = j === 0 ? 0 : j === rows ? last : 1 + (j - 1) * columns + (k % columns))
    if (k === columns) continue
    positions.set(m.positions.subarray(3 * i, 3 * i + 3), 3 * id)
    normals.set(m.normals.subarray(3 * i, 3 * i + 3), 3 * id)
    uvs.set([k / columns, j / rows], 2 * id)
  }
  positions.set([0, (rings[0][0] + rings[0][2]) / 2, rings[0][1]], 0)
  positions.set(
    [0, (rings[rows][0] + rings[rows][2]) / 2, (rings[rows][1] + rings[rows][3]) / 2],
    last * 3,
  )
  normals.set([0, 0, 1], 0)
  normals.set(withers ? [0, 1, 0] : [0, 0, -1], last * 3)
  const index: number[] = []
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = ids[m.indices[i]],
      b = ids[m.indices[i + 1]],
      c = ids[m.indices[i + 2]]
    if (a !== b && b !== c && c !== a) index.push(a, b, c)
  }
  const indices = Uint32Array.from(index)
  return {
    id: m.id,
    positions,
    normals,
    uvs,
    indices,
    tangents: deriveTangents({ positions, normals, uvs, indices }),
  }
}

export function joinNeck(world: RenderWorld) {
  const barrel = world.meshes.find((m) => m.id === 'barrel_coat')
  const neck = world.meshes.find((m) => m.id === 'withers_coat')
  if (!barrel || !neck) return world
  const coat = mantle(barrel, neck)
  return {
    ...world,
    meshes: world.meshes.filter((m) => m !== neck).map((m) => (m === barrel ? coat : m)),
    instances: world.instances.filter((row) => row.mesh !== neck.id),
  }
}

export const shoulders: Vec3 = [0, 1.01, -0.29]

function bendField(neckLength: number) {
  const span = 0.34 + (neckLength - 565) * 0.00028
  const at = (p: Float32Array, i: number) =>
    time.clamp((p[i * 3 + 1] - 0.42 * p[i * 3 + 2] - 1.105) / span, 0, 1)
  return { at, span }
}

// A strand belongs to one rigid part only if both roots and the tip follow it.
// Pack once in the rest pose so walking only uploads the flexible band.
export function splitDown(mesh: Mesh, neckLength: number, joined = false): Mesh[] {
  const { at } = bendField(neckLength)
  const { positions, normals, tangents } = mesh
  const ids = ['trunk_down_coat', mesh.id, 'withers_down_coat', 'limbs_down_coat']
  const groups: number[][] = [[], [], [], []]
  for (let i = 0; i < positions.length / 3; i += 3) {
    const a = at(positions, i),
      b = at(positions, i + 1),
      c = at(positions, i + 2)
    const lowest = Math.min(positions[3 * i + 1], positions[3 * i + 4], positions[3 * i + 7])
    groups[
      joined && lowest < blendHeight ? 3 : Math.max(a, b, c) === 0 ? 0 : Math.min(a, b, c) === 1 ? 2 : 1
    ].push(i)
  }
  return groups
    .map((starts, group): Mesh => {
      function gather(data: Float32Array, stride: number) {
        const packed = new Float32Array(starts.length * 3 * stride)
        starts.forEach((i, k) => packed.set(data.subarray(i * stride, (i + 3) * stride), k * 3 * stride))
        return packed
      }
      const indices = new Uint32Array(starts.length * 3)
      starts.forEach((i, k) => {
        for (let j = 0; j < 3; j++) indices[3 * k + j] = 3 * k + mesh.indices[i + j] - i
      })
      return {
        id: ids[group],
        positions: gather(positions, 3),
        normals: gather(normals, 3),
        tangents: tangents && gather(tangents, 4),
        indices,
      }
    })
    .filter((m) => m.indices.length)
}

// Skin and mane share a rest-space falloff. The gradient tilts the
// surface normal in the bend, where adjacent points turn by different amounts.
export function bindBend(mesh: Mesh, neckLength: number) {
  const rest = mesh.positions
  const { at, span } = bendField(neckLength)
  const amount = new Float32Array(rest.length / 3)
  const gradient = new Float32Array(amount.length)
  for (let i = 0; i < amount.length; i++) {
    const t = at(rest, i)
    amount[i] = t * t * (3 - 2 * t)
    gradient[i] = (6 * t * (1 - t)) / span
  }
  return (q: Quaternion): Mesh => {
    const positions = rest.slice(),
      normals = mesh.normals.slice(),
      tangents = mesh.tangents?.slice()
    const a = rotate(q, [1, 0, 0]),
      b = rotate(q, [0, 1, 0]),
      c = rotate(q, [0, 0, 1])
    const [px, py, pz] = shoulders
    for (let j = 0; j < amount.length; j++) {
      const w = amount[j]
      if (!w) continue
      const i = j * 3
      const x = rest[i] - px,
        y = rest[i + 1] - py,
        z = rest[i + 2] - pz
      const dx = a[0] * x + b[0] * y + c[0] * z - x,
        dy = a[1] * x + b[1] * y + c[1] * z - y,
        dz = a[2] * x + b[2] * y + c[2] * z - z
      positions[i] += w * dx
      positions[i + 1] += w * dy
      positions[i + 2] += w * dz
      const turn = (v: Float32Array, k: number, normal: boolean) => {
        const l = v[k],
          m = v[k + 1],
          n = v[k + 2]
        let u = l + w * (a[0] * l + b[0] * m + c[0] * n - l)
        let h = m + w * (a[1] * l + b[1] * m + c[1] * n - m)
        let r = n + w * (a[2] * l + b[2] * m + c[2] * n - n)
        if (normal) {
          const s = gradient[j] * (dx * u + dy * h + dz * r)
          h -= s
          r += 0.42 * s
        } else {
          const s = gradient[j] * (m - 0.42 * n)
          u += dx * s
          h += dy * s
          r += dz * s
        }
        const inverse = 1 / (Math.sqrt(u * u + h * h + r * r) || 1)
        v[k] = u * inverse
        v[k + 1] = h * inverse
        v[k + 2] = r * inverse
      }
      turn(normals, i, true)
      if (tangents) turn(tangents, 4 * j, false)
    }
    return { ...mesh, positions, normals, tangents, upload: 'immediate' }
  }
}
