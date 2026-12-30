import { add, cross, mul, sub, unit, type Vector } from 'everlight-engine/geometry'
import * as modeling from 'everlight-engine/modeling'
import { deriveTangents, type Mesh, type RenderWorld, type Vec3 } from '@everlight/rendering/host'

// At a material boundary both meshes carry the same positions and normals.
const read = (v: ArrayLike<number>, i: number): Vec3 => [v[3 * i], v[3 * i + 1], v[3 * i + 2]]
const mix = (a: Vector, b: Vector, t: number) => add(mul(a, 1 - t), mul(b, t))

// The order of the column limits sets the winding for each type of sweep.
// Rows run from the muzzle to the nape. Both charts address the original grid.
type Socket = { mid: number; radius: number; first: number; last: number }
function opening(stride: number, side: number, { mid, radius, first, last }: Socket) {
  const step = Math.sign(first - last)
  const id = (r: number, q: number) => r * stride + q
  const inside = new Set<number>()
  for (let r = mid - radius; r <= mid + radius; r++)
    for (let q = Math.min(first, last); q <= Math.max(first, last); q++) inside.add(id(r, q))
  const rim: number[] = []
  const far = mid + step * radius,
    near = mid - step * radius
  for (let r = mid; r !== far; r += step) rim.push(id(r, first))
  for (let q = first; q !== last; q -= step) rim.push(id(far, q))
  for (let r = far; r !== near; r -= step) rim.push(id(r, last))
  for (let q = last; q !== first; q += step) rim.push(id(near, q))
  for (let r = near; r !== mid; r += step) rim.push(id(r, first))
  function sample(data: Float32Array, angle: number, fraction: number) {
    const r = mid + step * radius * fraction * Math.sin(angle)
    const q = (last + first + (first - last) * fraction * Math.cos(angle)) / 2
    const a = Math.floor(r),
      b = Math.floor(q)
    const line = (j: number) => mix(read(data, id(j, b)), read(data, id(j, b + 1)), q - b)
    return mix(line(a), line(a + 1), r - a)
  }
  return { inside, rim, side, sample }
}

type Attachment = {
  mesh: string
  socket: (columns: number, side: number) => Socket
  radius: number
  tangent: number
  end: number
  reach?: number
  width?: (x: number, v: number) => number
}

export function joinCrown(world: RenderWorld, form: Attachment): RenderWorld {
  const head = world.meshes.find((m) => m.id === 'head_honey')
  const part = world.meshes.find((m) => m.id === form.mesh)
  if (!head || !part) return world
  const stride = head.indices[1]
  const sockets = [-1, 1].map((side) => opening(stride, side, form.socket(stride - 1, side)))
  const faces: number[] = []
  for (let i = 0; i < head.indices.length; i += 3) {
    const a = head.indices[i],
      b = head.indices[i + 1],
      c = head.indices[i + 2]
    if (!sockets.some(({ inside: s }) => s.has(a) && s.has(b) && s.has(c))) faces.push(a, b, c)
  }
  const points = Array.from(head.positions),
    shade = Array.from(head.normals)
  const positions = part.positions.slice(),
    normals = part.normals.slice()
  const width = part.indices[1],
    n = width - 1,
    half = positions.length / 6
  const rows = half / width - 1,
    end = Math.round(rows * form.end)
  for (const { rim, side, sample } of sockets) {
    const root: number[] = []
    const id = (j: number, k: number) => (side < 0 ? 0 : half) + j * width + k
    for (let k = 0; k <= n; k++) {
      const angle = (2 * Math.PI * (k % n)) / n
      const a = sample(head.positions, angle, form.radius)
      const normal = unit(sample(head.normals, angle, form.radius))
      if (k < n) {
        root.push(points.length / 3)
        points.push(...a)
        shade.push(...normal)
      }
      // Leave the skull tangent to its surface. Open gradually into the
      // authored fold. Keep the full grid for the ear lining and fur sampler.
      const b = add(a, mul(unit(sub(sample(head.positions, angle, 0.6), a)), form.tangent))
      if (form.width)
        for (let j = end; j <= rows; j++) {
          const i = 3 * id(j, k)
          positions[i] = side * form.width(Math.abs(positions[i]), j / rows)
        }
      const d = read(positions, id(end, k))
      const slope = sub(d, read(positions, id(end + 1, k)))
      const c = add(d, form.reach ? mul(unit(slope), form.reach) : mul(slope, end / 3))
      for (let j = 0; j < end; j++) {
        const t = j / end,
          s = 1 - t
        positions.set(
          add(
            add(mul(a, s * s * s), mul(b, 3 * t * s * s)),
            add(mul(c, 3 * t * t * s), mul(d, t * t * t)),
          ),
          3 * id(j, k),
        )
      }
      normals.set(normal, 3 * id(0, k))
    }
    faces.push(...modeling.bridgeLoops(rim, root))
    for (let j = 1; j <= (form.width ? rows - 1 : end); j++)
      for (let k = 0; k <= n; k++) {
        const along = sub(read(positions, id(j + 1, k)), read(positions, id(j - 1, k)))
        const across = sub(read(positions, id(j, (k + 1) % n)), read(positions, id(j, (k + n - 1) % n)))
        normals.set(unit(cross(along, across)), 3 * id(j, k))
      }
  }
  const skin = {
    ...head,
    positions: Float32Array.from(points),
    normals: Float32Array.from(shade),
    indices: Uint32Array.from(faces),
    uvs: undefined,
  }
  const leaf = { ...part, positions, normals }
  const crown = { ...skin, tangents: deriveTangents(skin) }
  const surface = { ...leaf, tangents: deriveTangents(leaf) }
  return { ...world, meshes: world.meshes.map((m) => (m === head ? crown : m === part ? surface : m)) }
}

export function joinEars(world: RenderWorld) {
  return joinCrown(world, {
    mesh: 'ears_velvet',
    socket(n, side) {
      const rows = Math.round((n * 60) / 64)
      const width = Math.round((n * 10) / 64)
      const first = side > 0 ? n - width : n / 2
      return {
        mid: Math.round((rows * 37) / 60),
        radius: Math.round((rows * 7) / 60),
        first,
        last: first + width,
      }
    },
    radius: 0.8,
    tangent: 0.032,
    end: 0.47,
    width: (x, v) => 0.18 + 0.022 * (1 - v) + 0.78 * (x - 0.156),
  })
}

// First row is welded to the temple. All fringe is sampled beyond row 0.32.
export function earFlex(mesh: Mesh, vertex: number) {
  if (mesh.id !== 'ears_velvet') return 1
  const width = mesh.indices[1],
    half = mesh.positions.length / 6
  const v = Math.floor((vertex % half) / width) / (half / width - 1)
  const t = Math.min(1, v / 0.32)
  return t * t * (3 - 2 * t)
}
