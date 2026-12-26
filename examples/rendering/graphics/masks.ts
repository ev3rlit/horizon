import { boxes, spheres, route, eyeZ, settings, type Height, type Mode } from './route'

/** CPU oracle. Forward (not unit ray) parameterization, with the top-left pixel at 0,0.
 * No renderer math, draw data, GPU samples or previous image participate in selection. */
const aspect = 16 / 9
const focal = 2 * Math.tan(route.fov / 2)
type Surface = { id: string; distance: number; clearance: number }
export function trace(u: number, v: number, z: number, raised = false): Surface | null {
  const dx = (u - 0.5) * focal * aspect
  const dy = (v - 0.5) * focal
  const floor = (route.eye - (raised ? 1 / 16 : 0)) / dy
  const x = Math.abs(dx * floor)
  // These are the two uniform planes in the fixture. The independent tests of
  // surface ordering never assume an extension under the curved shoulders.
  if (!(floor > 0) || (raised ? x < 3.6 || x > 4.05 || floor > 4.8 : x > 2.38)) return null
  let id = raised ? 'raised' : 'bed'
  let distance = floor
  let second = Infinity
  function add(name: string, t: number) {
    if (t < route.near) return
    if (t < distance) {
      second = distance
      distance = t
      id = name
    } else second = Math.min(second, t)
  }
  for (const item of boxes) {
    const [cx, cy, cz] = item.position
    const [w, h, d] = item.scale
    const front = z - cz - d / 2
    if (front > second || front + d < route.near) continue
    const a = (cx - w / 2) / dx
    const b = (cx + w / 2) / dx
    const near = Math.max(front, Math.min(a, b), (route.eye - cy - h / 2) / dy)
    const far = Math.min(front + d, Math.max(a, b), (route.eye - cy + h / 2) / dy)
    if (near <= far) add(item.id, near)
  }
  for (const item of spheres) {
    const [cx, cy, cz] = item.position
    const ax = -cx,
      ay = route.eye - cy,
      az = z - cz
    const a = 1 + dx * dx + dy * dy
    const b = 2 * (ax * dx - ay * dy - az)
    const c = ax * ax + ay * ay + az * az - item.radius * item.radius
    const disc = b * b - 4 * a * c
    if (disc < 0) continue
    const entry = (-b - Math.sqrt(disc)) / (2 * a)
    add(item.id, entry >= route.near ? entry : (-b + Math.sqrt(disc)) / (2 * a))
  }
  return { id, distance, clearance: second - distance }
}

type Sample = readonly [index: number, id: string, depth: number]
type Reveal = readonly [index: number, preceding: string, age: number]
export type Mask = {
  seq: number
  edges: Sample[]
  still: number[]
  reveals: Reveal[]
}

const lines = [0.578, 0.622, 0.664, 0.705, 0.747, 0.802, 0.856, 0.91]
function scan(width: number, height: number, y: number, seq: number) {
  const z = eyeZ(seq)
  const row: (Surface | null)[] = new Array(width).fill(null)
  const range = Math.ceil(((y + 0.5 - height / 2) * 2.38) / route.eye)
  for (let x = Math.max(0, width / 2 - range); x < Math.min(width, width / 2 + range); x++)
    row[x] = trace((x + 0.5) / width, (y + 0.5) / height, z)
  return row
}

export function select(height: Height) {
  const { width } = settings(height, 'native')
  const masks: Mask[] = Array.from({ length: route.frames }, (_, i) => ({
    seq: i + route.warm,
    edges: [],
    still: [],
    reveals: [],
  }))
  for (const v of lines) {
    const y = Math.floor(height * v)
    const rows = new Map<number, ReturnType<typeof scan>>()
    const line = (seq: number) => {
      const key = Math.min(239, Math.max(119, seq))
      if (!rows.has(key)) rows.set(key, scan(width, height, y, key))
      return rows.get(key)!
    }
    for (const mask of masks) {
      const { seq, edges, still } = mask
      const row = line(seq)
      const prev = line(seq - 1)
      const strip = new Set<number>()
      const newly: number[] = []
      for (let x = 1; x < width; x++) {
        const hit = row[x]
        if (!hit) continue
        if (row[x - 1] && row[x - 1]!.id !== hit.id)
          for (let j = x - 2; j <= x + 1; j++) if (row[j]) strip.add(j)
        if (hit.id !== 'bed') continue
        // Same output coordinate in all three frames, with no intervening occluder.
        if (
          prev[x] &&
          prev[x]!.id !== 'bed' &&
          line(seq + 1)[x]?.id === 'bed' &&
          line(seq + 2)[x]?.id === 'bed'
        )
          newly.push(x)
        if (
          (seq < 120 || seq >= 240) &&
          x % Math.ceil(width / 64) === 0 &&
          [-2, -1, 1, 2].every((k) => row[x + k]?.id === 'bed')
        )
          still.push(y * width + x)
      }
      for (const x of strip) edges.push([y * width + x, row[x]!.id, route.near / row[x]!.distance])
      // At most eight evenly distributed sightings per scanline, deterministically.
      for (let i = 0; i < Math.min(8, newly.length); i++) {
        const x = newly[Math.floor(((i + 0.5) * newly.length) / Math.min(8, newly.length))]
        for (let age = 0; age < 3; age++)
          masks[seq - route.warm + age].reveals.push([y * width + x, prev[x]!.id, age])
      }
    }
  }
  return masks
}

// Independent base-2/base-3 radical inverses. The projected image, not the ray, is shifted.
function offset(n: number, base: number) {
  let value = 0
  for (let k = 1; n; k++, n = Math.trunc(n / base)) value += (n % base) / base ** k
  return value - 0.5
}
export type DepthPoint = readonly [pixel: number, id: string, depth: number, vertical: number]
export function depths(height: Height, mode: Mode, seq: number) {
  const {
    inner: [w, h],
    temporal,
  } = settings(height, mode)
  const index = 1 + (seq % Math.max(8, Math.floor(8 * (height / h) ** 2)))
  const jx = temporal ? offset(index, 2) : 0,
    jy = temporal ? offset(index, 3) : 0
  const z = eyeZ(seq)
  const points: DepthPoint[] = []
  function probe(x: number, y: number, raised = false) {
    const u = (x + 0.5 - jx) / w,
      v = (y + 0.5 - jy) / h
    const p = trace(u, v, z, raised)
    if (!p || p.clearance < 0.005 || (raised && p.id !== 'raised')) return
    // Coverage rules at a triangle boundary can differ by a subpixel. Include
    // the boundary in the colour mask, but only unambiguous rays in depth.
    for (const [a, b] of [
      [-0.25, 0],
      [0.25, 0],
      [0, -0.25],
      [0, 0.25],
    ]) {
      if (trace(u + a / w, v + b / h, z, raised)?.id !== p.id) return
    }
    points.push([y * w + x, p.id, route.near / p.distance, (v - 0.5) * focal])
  }
  for (const line of lines) {
    const y = Math.floor(h * line)
    for (let col = -8; col <= 8; col++) probe(Math.floor(w * (0.5 + col * (line - 0.5) * 0.085)), y)
  }
  for (const side of [-1, 1])
    for (const d of [4.25, 4.55]) {
      const x = Math.floor(w * (0.5 + (side * 3.825) / (d * focal * aspect)))
      const y = Math.floor(h * (0.5 + (route.eye - 1 / 16) / (d * focal)))
      probe(x, y, true)
    }
  return points
}
