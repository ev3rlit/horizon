/** Surface patterns in the traveller's rest frame. +Y up, front towards -Z. */
import { geometry } from 'everlight-engine/geometry'
import { skin, type Influence } from '@everlight/skinning'
import type { Mat4, Vec3 } from 'everlight-engine/spatial'
import { Vector3 } from 'three'

export type Joint = string | readonly [string, string, number]
type Binding = Joint | ((p: Vec3, row: number) => Joint)
export type Section = readonly [y: number, width: number, depth: number, back?: number, lateral?: number]
export type Material = readonly [number, number]
export const fabric = (rgb: number, finish = 0): Material => [rgb, finish]
export const tau = 2 * Math.PI
const bend = (x: number, power: number) => Math.sign(x) * Math.abs(x) ** power
export const stitch = (a: string, b: string, y: number, start: number, end: number): Joint =>
  y <= start ? a : y >= end ? b : [a, b, (y - start) / (end - start)]

export function tailor() {
  const positions: Vec3[] = [],
    normals: Vec3[] = [],
    indices: number[] = [],
    dye: Material[] = [],
    weights: Joint[] = []
  // Share vertices across the wrap and differentiate the actual displaced
  // surface. This keeps a continuous highlight on a sleeve, including its folds.
  function surface(
    m: Material,
    n: number,
    rows: number,
    point: (a: number, i: number) => Vec3,
    binding: Binding,
  ) {
    const first = positions.length
    const index = (i: number, j: number) => first + i * n + ((j + n) % n)
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < n; j++) {
        const p = point((tau * j) / n, i)
        positions.push(p)
        dye.push(m)
        weights.push(typeof binding === 'function' ? binding(p, i) : binding)
      }
    const diff = (a: number, b: number) => new Vector3(...positions[a]).sub(new Vector3(...positions[b]))
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < n; j++) {
        const a = index(i, j),
          b = index(i, j + 1),
          c = a + n,
          d = b + n
        const up = diff(index(Math.min(i + 1, rows - 1), j), index(Math.max(i - 1, 0), j))
        const side = diff(b, index(i, j - 1))
        const normal = up.cross(side)
        if (normal.lengthSq() < 1e-20) normal.set(0, i === 0 ? -1 : 1, 0)
        normals.push(normal.normalize().toArray())
        if (i + 1 < rows) indices.push(a, c, b, b, c, d)
      }
  }
  function loft(
    binding: Binding,
    m: Material,
    profile: readonly Section[],
    x = 0,
    power = 1,
    n = 20,
    shape?: (p: Vec3, a: number) => Vec3,
  ) {
    surface(
      m,
      n,
      profile.length,
      (a, i) => {
        const [y, w, d, z = 0, shift = 0] = profile[i]
        const p: Vec3 = [x + shift + w * bend(Math.sin(a), power), y, z - d * bend(Math.cos(a), power)]
        return shape ? shape(p, a) : p
      },
      binding,
    )
  }
  function oval(binding: Binding, m: Material, center: Vec3, size: Vec3, power = 1, n = 14) {
    const [x, y, z] = center,
      [w, h, d] = size,
      count = Math.max(6, Math.floor(n * 0.62))
    loft(
      binding,
      m,
      Array.from({ length: count + 1 }, (_, i): Section => {
        const t = (i / count - 0.5) * (Math.PI - 0.0001),
          f = bend(Math.cos(t), power)
        return [y + h * bend(Math.sin(t), power), w * f, d * f, z]
      }),
      x,
      power,
      n,
    )
  }
  function cord(
    binding: Binding,
    m: Material,
    points: readonly Vec3[],
    radius: number | readonly number[],
    n = 8,
  ) {
    const path = points.map((p) => new Vector3(...p))
    let left = new Vector3(1, 0, 0)
    const axes = path.map((p, i) => {
      const axis = (path[i + 1] ?? p)
        .clone()
        .sub(path[i - 1] ?? p)
        .normalize()
      if (Math.abs(left.dot(axis)) > 0.98)
        left = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1)
      left = left.clone().addScaledVector(axis, -axis.dot(left)).normalize()
      return { x: left, z: left.clone().cross(axis) }
    })
    surface(
      m,
      n,
      path.length,
      (a, i) => {
        const r = typeof radius === 'number' ? radius : radius[i]
        return path[i]
          .clone()
          .addScaledVector(axes[i].x, r * Math.sin(a))
          .addScaledVector(axes[i].z, -r * Math.cos(a))
          .toArray()
      },
      binding,
    )
  }
  function finish(bind: Record<string, Mat4>) {
    const keys = Object.keys(bind)
    const g = geometry.create({ key: 'passage-traveller', positions })
    const rows: Influence[] = []
    for (const [i, k] of weights.entries()) {
      const vertexKey = g.pointKeys[i]
      if (typeof k === 'string') rows.push({ vertexKey, jointKey: k, weight: 1 })
      else
        rows.push(
          { vertexKey, jointKey: k[0], weight: 1 - k[2] },
          { vertexKey, jointKey: k[1], weight: k[2] },
        )
    }
    const binding = skin.bind(g, keys, rows, { inverseBind: skin.inverseBind(bind, undefined, keys) })
    const { offsets, joints, values } = binding.table
    const vertices = new Float32Array(positions.length * 16)
    for (const [i, p] of positions.entries()) {
      const [rgb, finish] = dye[i],
        o = offsets[i],
        last = offsets[i + 1] - 1
      vertices.set(
        [
          ...p,
          joints[o],
          ...normals[i],
          joints[last],
          ((rgb >> 16) & 255) / 255,
          ((rgb >> 8) & 255) / 255,
          (rgb & 255) / 255,
          finish,
          values[o],
          0,
          0,
          0,
        ],
        16 * i,
      )
    }
    return { binding, vertices, indices: new Uint32Array(indices), keys }
  }
  return { surface, loft, oval, cord, finish }
}
export type Tailor = ReturnType<typeof tailor>
