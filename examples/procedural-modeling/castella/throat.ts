import * as modeling from 'everlight-engine/modeling'
import { add, sub, unit, cross, mul, type Vector } from 'everlight-engine/geometry'
import {
  deriveTangents,
  rotate,
  type Instance,
  type Mesh,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import type { Exhibit } from '../studio'
import { bindThroatCoat } from './coat'
import { bindDown } from './down'

const at = (p: Float32Array, i: number): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
const mix = (a: Vector, b: Vector, t: number) => add(mul(a, 1 - t), mul(b, t))
const find = (world: RenderWorld, id: string) => world.meshes.find((m) => m.id === id)

// Keep the closed controls for skinning. In the visible surface, remove
// both caps, including their hair. Never intersect two moving skins.
function trim(m: Mesh, inside: (i: number) => boolean) {
  const indices: number[] = []
  for (let j = 0; j < m.indices.length; j += 3) {
    const a = m.indices[j],
      b = m.indices[j + 1],
      c = m.indices[j + 2]
    if (!(inside(a) && inside(b) && inside(c))) indices.push(a, b, c)
  }
  return Uint32Array.from(indices)
}

export function throatCuts(world: RenderWorld, neckLength: number) {
  const skull = find(world, 'head_honey'),
    neck = find(world, 'barrel_coat')
  if (!skull || !neck) return
  // Nearest complete station below the jaw, independent of tessellation.
  const goal = 1.446 + (0.73 * (neckLength - 565)) / 1000
  let level = -Infinity
  for (let i = 1; i < neck.positions.length; i += 3) {
    const y = neck.positions[i]
    if (Math.abs(y - goal) < Math.abs(level - goal)) level = y
  }
  if (Math.abs(level - goal) > 0.05) return
  const base: number[] = []
  for (let i = 0; i < neck.positions.length / 3; i++)
    if (neck.positions[3 * i + 1] === level) base.push(i)
  if (base.length < 8) return
  const center = base.reduce((sum, i) => sum + neck.positions[i * 3 + 2], 0) / base.length
  // Split the twist between looking along the path and turning to the viewer.
  const angle = (i: number) =>
    (Math.atan2(neck.positions[i * 3 + 2] - center, neck.positions[i * 3]) - 0.68 + 2 * Math.PI) %
    (2 * Math.PI)
  base.sort((a, b) => angle(a) - angle(b))
  const stride = skull.indices[1],
    n = stride - 1
  const row = (x: number) => Math.round((n * x) / 64)
  const start = row(24),
    end = row(55),
    mid = row(39),
    left = row(4),
    right = row(28)
  const id = (r: number, c: number) => r * stride + c
  const rim: number[] = []
  for (let r = mid; r < end; r++) rim.push(id(r, left))
  for (let c = left; c < right; c++) rim.push(id(end, c))
  for (let r = end; r > start; r--) rim.push(id(r, right))
  for (let c = right; c > left; c--) rim.push(id(start, c))
  for (let r = start; r < mid; r++) rim.push(id(r, left))
  const cuts = new Map([
    [neck.id, trim(neck, (i) => neck.positions[i * 3 + 1] >= level)],
    [
      skull.id,
      trim(
        skull,
        (i) =>
          i >= start * stride && i < (end + 1) * stride && i % stride >= left && i % stride <= right,
      ),
    ],
  ])
  // The inner oval follows the cheek contours, staying clear of eyes and ears.
  const inset = base.map((_, i) => {
    const theta = (2 * Math.PI * i) / base.length
    const u = (n / 64) * (39 + 13.2 * Math.sin(theta)),
      v = (n / 64) * (16 - 10 * Math.cos(theta))
    const r = Math.floor(u),
      c = Math.floor(v)
    return (p: Float32Array) => {
      const line = (j: number) => mix(at(p, id(j, c)), at(p, id(j, c + 1)), v - c)
      return mix(line(r), line(r + 1), u - r)
    }
  })
  return { base, rim, cuts, inset }
}

// Head scaling is non-uniform. Put both boundary rings and their inverse
// transpose normals into the same frame before interpolating between them.
function frame(pose: RenderWorld, id: string) {
  const row = pose.instances.find((r) => r.mesh === id)!
  const mesh = find(pose, id)!
  const { scale = 1, rotation = [0, 0, 0, 1] } = row
  const s = typeof scale === 'number' ? [scale, scale, scale] : scale
  const point = (p: Vector) =>
    add(row.position, rotate(rotation, [p[0] * s[0], p[1] * s[1], p[2] * s[2]]))
  const normal = (v: Vector) => unit(rotate(rotation, [v[0] / s[0], v[1] / s[1], v[2] / s[2]]))
  return { mesh, point, normal, scale: s[0] }
}

export function bindThroat(rest: RenderWorld, model: Exhibit) {
  const cut = throatCuts(rest, model.dimensions.neckLength)
  if (!cut) return (pose: RenderWorld) => pose
  const { rim, base, inset, cuts } = cut
  const n = base.length,
    steps = n > 32 ? 12 : 6
  const cap = (steps + 1) * n
  const ring = (j: number) => base.map((_, i) => j * n + i)
  const triangles: number[] = []
  for (let j = 0; j < steps; j++) triangles.push(...modeling.bridgeLoops(ring(j), ring(j + 1)))
  triangles.push(
    ...modeling.bridgeLoops(
      ring(steps),
      rim.map((_, i) => cap + i),
    ),
  )
  const indices = Uint32Array.from(triangles)
  function shape(pose: RenderWorld) {
    const neck = frame(pose, 'barrel_coat'),
      head = frame(pose, 'head_honey')
    const positions = new Float32Array((cap + rim.length) * 3),
      normals = new Float32Array(positions.length)
    for (let i = 0; i < n; i++) {
      positions.set(neck.point(at(neck.mesh.positions, base[i])), i * 3)
      normals.set(neck.normal(at(neck.mesh.normals, base[i])), i * 3)
      positions.set(head.point(inset[i](head.mesh.positions)), 3 * (steps * n + i))
      normals.set(head.normal(inset[i](head.mesh.normals)), 3 * (steps * n + i))
    }
    rim.forEach((v, i) => {
      positions.set(head.point(at(head.mesh.positions, v)), (cap + i) * 3)
      normals.set(head.normal(at(head.mesh.normals, v)), (cap + i) * 3)
    })
    const along = (j: number, i: number) =>
      sub(at(positions, j * n + ((i + 1) % n)), at(positions, j * n + ((i + n - 1) % n)))
    const tangent = (j: number, i: number) => unit(cross(along(j, i), at(normals, j * n + i)))
    for (let i = 0; i < n; i++) {
      const a = at(positions, i),
        d = at(positions, steps * n + i)
      const length = Math.hypot(...sub(d, a))
      const b = add(a, mul(tangent(0, i), length * 0.44)),
        c = sub(d, mul(tangent(steps, i), length * 0.34))
      for (let j = 1; j < steps; j++) {
        const t = j / steps,
          s = 1 - t
        positions.set(
          add(
            add(mul(a, s * s * s), mul(b, 3 * s * s * t)),
            add(mul(c, 3 * s * t * t), mul(d, t * t * t)),
          ),
          3 * (j * n + i),
        )
      }
    }
    for (let j = 1; j < steps; j++)
      for (let i = 0; i < n; i++) {
        const v = j * n + i,
          long = sub(at(positions, v + n), at(positions, v - n))
        normals.set(unit(cross(long, along(j, i))), 3 * v)
      }
    return { positions, normals, scale: neck.scale }
  }
  const seed = shape(rest)
  const surface = bindThroatCoat({
    id: 'throat_coat',
    indices,
    positions: seed.positions,
    normals: seed.normals,
  })
  const down = bindDown(surface)
  const source = rest.instances.find((r) => r.mesh === 'barrel_coat')!.surface
  const material = rest.surfaces.find((s) => s.id === source)!
  const coat = { ...material, id: 'throat', program: 'calfThroat' }
  const rows: Instance[] = ['throat_coat', 'throat_down_coat'].map((id, i) => ({
    id,
    mesh: id,
    surface: coat.id,
    position: [0, 0, 0],
    castShadow: i === 0,
  }))
  return (pose: RenderWorld): RenderWorld => {
    const { positions, normals, scale } = pose === rest ? seed : shape(pose)
    const skin: Mesh = {
      ...surface,
      positions,
      normals,
      tangents: deriveTangents({ positions, normals, indices }),
      upload: 'immediate',
    }
    const meshes = pose.meshes.map((m) => (cuts.has(m.id) ? { ...m, indices: cuts.get(m.id)! } : m))
    return {
      ...pose,
      meshes: [...meshes, skin, down(skin, scale)],
      instances: [...pose.instances, ...rows],
      surfaces: [...pose.surfaces, coat],
    }
  }
}
