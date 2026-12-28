import { add, cross, dot, normalize, scaleVector, subtract } from './math.js'
import type { Mesh, Vec3 } from './types.js'
import { fault } from './fault.js'

/** Derives tangents from positions, normals and UVs. The bitangent
 * `cross(normal, tangent.xyz) * tangent.w` points to smaller v, up in the image, as glTF
 * normal maps expect. */
export function deriveTangents(
  mesh: Pick<Mesh, 'positions' | 'normals' | 'uvs' | 'indices'>,
): Float32Array {
  const { positions, normals, uvs, indices } = mesh
  const count = positions.length / 3
  const out = new Float32Array(count * 4)
  const along = new Float64Array(count * 3)
  const down = new Float64Array(count * 3)
  if (uvs)
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]]
      const e1 = subtract(read(positions, b), read(positions, a))
      const e2 = subtract(read(positions, c), read(positions, a))
      const [u1, v1] = [uvs[b * 2] - uvs[a * 2], uvs[b * 2 + 1] - uvs[a * 2 + 1]]
      const [u2, v2] = [uvs[c * 2] - uvs[a * 2], uvs[c * 2 + 1] - uvs[a * 2 + 1]]
      const area = u1 * v2 - u2 * v1
      if (area === 0) continue
      const s = Math.sign(area)
      for (const vertex of [a, b, c])
        for (let k = 0; k < 3; k++) {
          along[vertex * 3 + k] += s * (e1[k] * v2 - e2[k] * v1)
          down[vertex * 3 + k] += s * (e2[k] * u1 - e1[k] * u2)
        }
    }
  for (let i = 0; i < count; i++) {
    const n = read(normals, i)
    const t = read(along, i)
    // Without usable UVs any direction along the surface will do.
    const any = cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)
    const tangent = normalize(subtract(t, scaleVector(n, dot(n, t))), normalize(any, [1, 0, 0]))
    out.set([...tangent, dot(cross(n, tangent), read(down, i)) > 0 ? -1 : 1], i * 4)
  }
  return out
}
const read = (data: ArrayLike<number>, i: number): Vec3 => [
  data[i * 3],
  data[i * 3 + 1],
  data[i * 3 + 2],
]

type Point = Readonly<{ position: Vec3; normal: Vec3; uv: readonly [number, number] }>
type Part = Readonly<{
  positions: number[]
  normals: number[]
  uvs: number[]
  indices: number[]
  levels: { indices: number[]; error: number }[]
}>

/** Builds a surface from a grid of points. `u` runs right and `v` down when it is seen from
 * the front. Coarser levels skip rows and columns, so they need no vertices of their own. */
function grid(
  columns: number,
  rows: number,
  at: (u: number, v: number) => Point,
  options: { levels?: number; antiDiagonal?: (u: number, v: number) => boolean } = {},
): Part {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= columns; i++) {
      const p = at(i / columns, j / rows)
      positions.push(...p.position)
      normals.push(...p.normal)
      uvs.push(...p.uv)
    }
  const index = (i: number, j: number) => j * (columns + 1) + i
  const same = (a: number, b: number) =>
    [0, 1, 2].every((k) => Math.abs(positions[a * 3 + k] - positions[b * 3 + k]) < 1e-9)
  const triangles = (stride: number) => {
    const out: number[] = []
    // Poles collapse one side of a cell, and an empty triangle only costs time.
    const push = (a: number, b: number, c: number) => {
      if (!same(a, b) && !same(b, c) && !same(a, c)) out.push(a, b, c)
    }
    for (let j = 0; j < rows; j += stride)
      for (let i = 0; i < columns; i += stride) {
        const [a, b] = [index(i, j), index(i + stride, j)]
        const [c, d] = [index(i, j + stride), index(i + stride, j + stride)]
        const [u, v] = [(i + stride / 2) / columns, (j + stride / 2) / rows]
        if (options.antiDiagonal?.(u, v)) {
          push(a, c, b)
          push(b, c, d)
        } else {
          push(a, c, d)
          push(a, d, b)
        }
      }
    return out
  }
  const error = (stride: number) => {
    let worst = 0
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= columns; i++) {
        const [i0, j0] = [
          Math.min(Math.floor(i / stride) * stride, columns - stride),
          Math.min(Math.floor(j / stride) * stride, rows - stride),
        ]
        const [s, t] = [(i - i0) / stride, (j - j0) / stride]
        const corner = (di: number, dj: number, weight: number) =>
          scaleVector(read(positions, index(i0 + di * stride, j0 + dj * stride)), weight)
        const flat = [
          corner(0, 0, (1 - s) * (1 - t)),
          corner(1, 0, s * (1 - t)),
          corner(0, 1, (1 - s) * t),
          corner(1, 1, s * t),
        ].reduce(add)
        worst = Math.max(worst, Math.hypot(...subtract(flat, read(positions, index(i, j)))))
      }
    return worst
  }
  const levels: Part['levels'] = []
  let last = 0
  for (let level = 1; level <= (options.levels ?? 0); level++) {
    const stride = 2 ** level
    if (columns % stride || rows % stride) break
    last = Math.max(last, error(stride))
    levels.push({ indices: triangles(stride), error: last })
  }
  return { positions, normals, uvs, indices: triangles(1), levels }
}

function build(id: string, parts: readonly Part[]): Mesh {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (const part of parts) {
    const base = positions.length / 3
    for (const index of part.indices) indices.push(base + index)
    for (const v of part.positions) positions.push(v)
    for (const v of part.normals) normals.push(v)
    for (const v of part.uvs) uvs.push(v)
  }
  const mesh = {
    id,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    ...(parts.length === 1 &&
      parts[0].levels.length > 0 && {
        levels: parts[0].levels.map((level) => ({
          indices: new Uint32Array(level.indices),
          error: level.error,
        })),
      }),
  }
  return { ...mesh, tangents: deriveTangents(mesh) }
}

function positive(
  id: string,
  values: Record<string, number>,
  integers: Record<string, [number, number]>,
) {
  for (const [name, value] of Object.entries(values)) {
    const range = integers[name]
    const good = range
      ? Number.isInteger(value) && value >= range[0] && value <= range[1]
      : value > 0 && Number.isFinite(value)
    if (!good)
      throw fault(
        'meshOption',
        [id, name],
        range ? `Expected an integer from ${range[0]} to ${range[1]}.` : 'Expected a positive number.',
        { value: String(value) },
      )
  }
}

/** Creates a box around the origin. Every face shows the whole texture. */
export function boxMesh(id: string, size: Vec3 | number = 1): Mesh {
  const s: Vec3 = typeof size === 'number' ? [size, size, size] : size
  positive(id, { x: s[0], y: s[1], z: s[2] }, {})
  const faces: readonly [Vec3, Vec3][] = [
    [
      [1, 0, 0],
      [0, 0, -1],
    ],
    [
      [-1, 0, 0],
      [0, 0, 1],
    ],
    [
      [0, 1, 0],
      [1, 0, 0],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
    ],
    [
      [0, 0, 1],
      [1, 0, 0],
    ],
    [
      [0, 0, -1],
      [-1, 0, 0],
    ],
  ]
  return build(
    id,
    faces.map(([normal, right]) => {
      const up = cross(normal, right)
      return grid(1, 1, (u, v) => {
        const p = add(normal, add(scaleVector(right, 2 * u - 1), scaleVector(up, 1 - 2 * v)))
        return {
          position: [(p[0] * s[0]) / 2, (p[1] * s[1]) / 2, (p[2] * s[2]) / 2],
          normal,
          uv: [u, v],
        }
      })
    }),
  )
}
/** Creates a horizontal plane that faces up, centred on the origin. */
export function planeMesh(
  id: string,
  options: Readonly<{ width?: number; depth?: number; segments?: number; tiles?: number }> = {},
): Mesh {
  const { width = 1, depth = 1, segments = 1, tiles = 1 } = options
  positive(id, { width, depth, segments, tiles }, { segments: [1, 4096] })
  return build(id, [
    grid(segments, segments, (u, v) => ({
      position: [(u - 0.5) * width, 0, (v - 0.5) * depth],
      normal: [0, 1, 0],
      uv: [u * tiles, v * tiles],
    })),
  ])
}
/** Creates a sphere of latitude and longitude with coarser levels down to eight segments. */
export function sphereMesh(
  id: string,
  options: Readonly<{ radius?: number; segments?: number }> = {},
): Mesh {
  const { radius = 0.5, segments = 32 } = options
  positive(id, { radius, segments }, { segments: [4, 4096] })
  if (segments % 2) throw fault('meshOption', [id, 'segments'], 'Expected an even number.', { segments })
  return build(id, [
    grid(
      segments,
      segments / 2,
      (u, v) => {
        // Keep u=1 for the texture but evaluate its position at the same
        // meridian as u=0. The two corners own one topological vertex.
        const [theta, phi] = [v * Math.PI, (u === 1 ? 0 : u) * 2 * Math.PI]
        // Exact at the poles, so that the triangles there collapse.
        const ring = v === 0 || v === 1 ? 0 : Math.sin(theta)
        const n: Vec3 = [-Math.cos(phi) * ring, Math.cos(theta), Math.sin(phi) * ring]
        return { position: scaleVector(n, radius), normal: n, uv: [u, v] }
      },
      { levels: Math.max(0, Math.floor(Math.log2(segments / 8))) },
    ),
  ])
}
/** Creates a closed upright cylinder around the origin. */
export function cylinderMesh(
  id: string,
  options: Readonly<{ radius?: number; height?: number; segments?: number }> = {},
): Mesh {
  const { radius = 0.5, height = 1, segments = 32 } = options
  positive(id, { radius, height, segments }, { segments: [3, 4096] })
  // The bottom cap goes round backwards. Sample the very same ring as the
  // side, including at the two UV endpoints and the opposite meridian.
  const ring = (u: number): Vec3 => {
    const index = (Math.round(u * segments) + segments) % segments
    const angle = (index / segments) * 2 * Math.PI
    return [-Math.cos(angle), 0, Math.sin(angle)]
  }
  const side = grid(segments, 1, (u, v) => ({
    position: add(scaleVector(ring(u), radius), [0, (0.5 - v) * height, 0]),
    normal: ring(u),
    uv: [u, v],
  }))
  const cap = (sign: 1 | -1) =>
    grid(segments, 1, (u, v) => {
      const p = scaleVector(ring(sign * u), radius * v)
      return {
        position: [p[0], (sign * height) / 2, p[2]],
        normal: [0, sign, 0],
        uv: [0.5 + p[0] / radius / 2, 0.5 + (sign * p[2]) / radius / 2],
      }
    })
  return build(id, [side, cap(1), cap(-1)])
}

function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ seed
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32
}
/** Smooth value noise from -1 to 1. */
function noise(p: Vec3, seed: number): number {
  const base = p.map(Math.floor)
  const f = p.map((v, i) => {
    const t = v - base[i]
    return t * t * t * (t * (t * 6 - 15) + 10)
  })
  let sum = 0
  for (let corner = 0; corner < 8; corner++) {
    const offset = [corner & 1, (corner >> 1) & 1, corner >> 2]
    const weight = offset.reduce((w, o, i) => w * (o ? f[i] : 1 - f[i]), 1)
    sum += weight * hash(base[0] + offset[0], base[1] + offset[1], base[2] + offset[2], seed)
  }
  return sum * 2 - 1
}
/** Flat faces that planes at random places cut off a sphere. Lengths are shares of its radius. */
export type SphereCuts = Readonly<{
  count: number
  /** Nearest and farthest distance of a plane from the centre. */
  distance?: readonly [number, number]
  /** Width over which the edges between two faces are rounded. */
  softness?: number
}>
/** Creates a sphere that octaves of noise push in and out, after planes cut it if `cuts` asks for
 * them. Equal seeds give equal meshes. `detail` is the power of two of its grid, and each level
 * below 8 cells is left out. */
export function displacedSphereMesh(
  id: string,
  options: Readonly<{
    seed?: number
    radius?: number
    detail?: number
    /** Height of the coarsest octave as a share of the radius. */
    amplitude?: number
    /** Bumps of the coarsest octave per radius. */
    frequency?: number
    octaves?: number
    cuts?: SphereCuts
  }> = {},
): Mesh {
  const { seed = 1, radius = 0.5, detail = 5, amplitude = 0.12, frequency = 2.3, octaves = 5 } = options
  const { count = 0, distance: [near, far] = [0.62, 0.92], softness = 0.06 } = options.cuts ?? {}
  positive(id, { radius, detail, frequency, octaves, softness }, { detail: [2, 9], octaves: [1, 16] })
  if (!Number.isInteger(seed)) throw fault('meshOption', [id, 'seed'], 'Expected an integer.')
  if (!(amplitude >= 0 && amplitude < 1))
    throw fault('meshOption', [id, 'amplitude'], 'Expected a number from 0 up to 1.')
  if (!(Number.isInteger(count) && count >= 0 && count <= 256))
    throw fault('meshOption', [id, 'cuts', 'count'], 'Expected an integer from 0 to 256.')
  if (!(near > 0 && far >= near && far < Infinity))
    throw fault('meshOption', [id, 'cuts', 'distance'], 'Expected two rising positive numbers.')
  const cells = 2 ** detail
  const cuts = Array.from({ length: count }, (_, i) => {
    const z = hash(i, 1, 0, seed) * 2 - 1
    const angle = hash(i, 2, 0, seed) * 2 * Math.PI
    const ring = Math.sqrt(1 - z * z)
    const normal: Vec3 = [ring * Math.cos(angle), z, ring * Math.sin(angle)]
    return { normal, distance: near + (far - near) * hash(i, 3, 0, seed) }
  })
  const surface = (direction: Vec3): Vec3 => {
    let r = 1
    for (const { normal, distance } of cuts) {
      const facing = dot(direction, normal)
      if (facing <= 0) continue
      // A smooth minimum rounds the edges.
      const other = distance / facing
      const h = Math.max(softness - Math.abs(r - other), 0) / softness
      r = Math.min(r, other) - (h * h * softness) / 4
    }
    let height = amplitude
    let rate = frequency
    // Bumps smaller than a few cells would only make the shape jagged.
    for (let octave = 0; octave < octaves && rate < cells / 6; octave++) {
      r += height * noise(scaleVector(direction, rate), seed + octave)
      height *= 0.5
      rate *= 2.1
    }
    return scaleVector(direction, Math.max(r, 0.05) * radius)
  }
  const decode = (x: number, y: number): Vec3 => {
    const z = 1 - Math.abs(x) - Math.abs(y)
    const t = Math.max(-z, 0)
    return normalize([x - Math.sign(x || 1) * t, z, -(y - Math.sign(y || 1) * t)])
  }
  return build(id, [
    grid(
      cells,
      cells,
      (u, v) => {
        const direction = decode(u * 2 - 1, 1 - v * 2)
        const side = normalize(cross(Math.abs(direction[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], direction))
        const other = cross(direction, side)
        const step = 1 / cells
        const slope = (axis: Vec3) =>
          subtract(
            surface(normalize(add(direction, scaleVector(axis, step)))),
            surface(normalize(subtract(direction, scaleVector(axis, step)))),
          )
        return {
          position: surface(direction),
          normal: normalize(cross(slope(side), slope(other)), direction),
          uv: [u, v],
        }
      },
      {
        levels: Math.max(0, detail - 3),
        // The mapping folds along the diagonals that go around the centre.
        antiDiagonal: (u, v) => (u - 0.5) * (v - 0.5) > 0,
      },
    ),
  ])
}
