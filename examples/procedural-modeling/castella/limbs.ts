import * as modeling from 'everlight-engine/modeling'
import { deriveTangents, type Mesh, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { mantle, joinNeck } from './mantle'
import { add, cross, sub, unit } from 'everlight-engine/geometry'

const read = (p: ArrayLike<number>, i: number): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]

// Open four windows in the underside of the mantle, in its longitudinal
// and angular coordinates. The innermost strips stay between the limbs.
function socket(front: boolean, side: number, columns: number, neck: boolean) {
  const scale = columns / 60
  const start = Math.round((front ? (neck ? 30 : 34) : 12) * scale)
  const end = Math.round((front ? (neck ? 44 : 47) : 25) * scale)
  const inner = 1,
    outer = Math.round(14 * scale)
  const id = (r: number, s: number) => 1 + (r - 1) * columns + (3 * columns) / 4 + side * s
  const inside = new Set<number>()
  for (let r = start; r <= end; r++) for (let s = inner; s <= outer; s++) inside.add(id(r, s))
  // Winding starts on the outside and travels towards the tail, like the
  // authored leg section. Mirror the winding as well as the leg.
  const rim: number[] = []
  const mid = Math.round((start + end) / 2)
  for (let r = mid; r > start; r--) rim.push(id(r, outer))
  for (let s = outer; s > inner; s--) rim.push(id(start, s))
  for (let r = start; r < end; r++) rim.push(id(r, inner))
  for (let s = inner; s < outer; s++) rim.push(id(end, s))
  for (let r = end; r > mid; r--) rim.push(id(r, outer))
  return { rim, inside, side, front }
}

// A shared perimeter lets the shoulder and haunch bend without a second
// surface passing through the belly. Keep the original shins and hoof sockets.
function stitch(torso: Mesh, fore: Mesh, hind: Mesh, neck: boolean): Mesh {
  const columns = fore.indices[1] > 20 ? 60 : 24
  const sockets = [true, false].flatMap((front) =>
    [-1, 1].map((side) => socket(front, side, columns, neck)),
  )
  const points: number[] = []
  const faces: number[] = []
  const addPoint = (p: Vec3) => points.push(...p) / 3 - 1
  const lookup = new Map<number, number>()
  function keep(i: number) {
    if (!lookup.has(i)) lookup.set(i, addPoint(read(torso.positions, i)))
    return lookup.get(i)!
  }
  for (let i = 0; i < torso.indices.length; i += 3) {
    const a = torso.indices[i],
      b = torso.indices[i + 1],
      c = torso.indices[i + 2]
    if (!sockets.some(({ inside: s }) => s.has(a) && s.has(b) && s.has(c)))
      faces.push(keep(a), keep(b), keep(c))
  }
  const flexible = new Set<number>()
  for (const { rim, side, front } of sockets) {
    const limb = front ? fore : hind
    const width = limb.indices[1],
      n = width - 1,
      half = limb.positions.length / 6
    const row = (r: number, k: number) =>
      read(limb.positions, (side < 0 ? 0 : half) + r * width + (side < 0 ? (n * 1.5 - k) % n : k))
    const last = Math.round(((half / width - 1) * 7) / (front ? 13 : 14))
    function triangle(a: number, b: number, c: number) {
      if (side === 1) faces.push(a, b, c)
      else faces.push(a, c, b)
    }
    const join = (a: number[], b: number[]) => faces.push(...modeling.bridgeLoops(a, b, side < 0))
    const pole = addPoint(row(0, 0))
    let lower: number[] = []
    for (let r = 1; r <= last; r++) {
      const ring = Array.from({ length: n }, (_, k) => addPoint(row(r, k)))
      if (r === 1) ring.forEach((v, k) => triangle(pole, v, ring[(k + 1) % n]))
      else join(lower, ring)
      lower = ring
    }
    const edge = rim.map(keep)
    const steps = columns === 60 ? 10 : 5
    const base = lower
    const section = (k: number) => row(Math.round(((half / width - 1) * 9) / (front ? 13 : 14)), k)
    for (let j = 1; j < steps; j++) {
      const t = j / steps,
        v = 1 - t
      const ring = base.map((index, k) => {
        const a = read(points, index),
          thigh = section(k)
        const h = (k * edge.length) / n,
          s = Math.floor(h),
          mix = h - s
        const left = read(points, edge[s]),
          right = read(points, edge[(s + 1) % edge.length])
        const blend = (i: number) => {
          const d = left[i] * (1 - mix) + right[i] * mix
          const b = i === 1 ? a[i] + (d - a[i]) * 0.44 : a[i] + (thigh[i] - a[i]) * 0.36
          const c =
            i === 1
              ? d - (d - a[i]) * (0.09 + 0.24 * (1 + Math.cos((2 * Math.PI * k) / n)) * 0.5)
              : thigh[i] * 0.8 + d * 0.2
          return v * v * v * a[i] + 3 * t * v * v * b + 3 * t * t * v * c + t * t * t * d
        }
        return addPoint([blend(0), blend(1), blend(2)])
      })
      join(lower, ring)
      ring.forEach((i) => flexible.add(i))
      lower = ring
    }
    join(lower, edge)
    edge.forEach((i) => flexible.add(i))
  }
  const positions = Float32Array.from(points),
    indices = Uint32Array.from(faces)
  // Relax only the collar and its edge, keeping the belly, knees and neck fixed.
  const neighbours = new Map<number, number[]>()
  for (const i of flexible) neighbours.set(i, [])
  for (let i = 0; i < indices.length; i += 3)
    for (let j = 0; j < 3; j++) neighbours.get(indices[i + j])?.push(indices[i + ((j + 1) % 3)])
  for (let round = 0; round < (columns === 60 ? 9 : 3); round++) {
    const prev = positions.slice()
    for (const [i, links] of neighbours)
      for (let k = 0; k < 3; k++) {
        let sum = 0
        for (const j of links) sum += prev[j * 3 + k]
        positions[3 * i + k] = 0.46 * prev[3 * i + k] + (0.54 * sum) / links.length
      }
  }
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    const origin = read(positions, a)
    const normal = cross(sub(read(positions, b), origin), sub(read(positions, c), origin))
    for (const j of [a, b, c]) normals.set(add(read(normals, j), normal), j * 3)
  }
  for (let i = 0; i < normals.length / 3; i++) normals.set(unit(read(normals, i)), i * 3)
  return {
    id: torso.id,
    positions,
    normals,
    indices,
    tangents: deriveTangents({ positions, normals, indices }),
  }
}

export function joinLimbs(world: RenderWorld): RenderWorld {
  const find = (id: string) => world.meshes.find((m) => m.id === id)
  const barrel = find('barrel_coat'),
    neck = find('withers_coat')
  const fore = find('forelegs_coat'),
    hind = find('hindlegs_coat')
  if (!barrel || !fore || !hind) return joinNeck(world)
  const skin = stitch(mantle(barrel, neck), fore, hind, !!neck)
  const omit = new Set([neck?.id, fore.id, hind.id])
  return {
    ...world,
    meshes: world.meshes.filter((m) => !omit.has(m.id)).map((m) => (m === barrel ? skin : m)),
    instances: world.instances.filter((row) => !omit.has(row.mesh)),
  }
}
