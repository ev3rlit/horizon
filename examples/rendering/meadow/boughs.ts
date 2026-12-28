import type { ReceiverVolume } from './receivers'
import type { Pose } from './camera'
import type { Land } from './land'
import { meadow } from './planting'

export const shoots = 1280
export const recordCount = 384 + shoots
export const rangeStart = 8 * recordCount
export const structureSize = 55400
export const sectionSize = 16,
  jointCapacity = 32768
export const fullyBranched = 6.12
export const lastBough = 9.32

// The leading records describe the normal tree and the sprigs. Their
// supplementary paths are shared by all trees, including invisible casters.
// Each range contains complete 16-segment groups and isolated padding.
function sections(tree: Float32Array) {
  if (tree.length !== 8 * structureSize) throw Error('Invalid branch survey')
  let next = rangeStart + 8
  return Array.from({ length: 8 }, (_, species) => {
    const header = 8 * (rangeStart + species)
    const first = tree[header],
      count = tree[header + 1]
    if (first !== next || !Number.isInteger(count) || count <= 0) throw Error('Invalid branch range')
    next += 2 * Math.ceil(count / sectionSize) * sectionSize
    if (next > structureSize || (species === 7 && next !== structureSize))
      throw Error('Invalid branch extent')
    const result = []
    for (let i = first; i < first + count * 2; i += sectionSize * 2) {
      let lx = Infinity,
        ly = Infinity,
        lz = Infinity,
        hx = -Infinity,
        hy = -Infinity,
        hz = -Infinity
      for (let k = i; k < Math.min(i + sectionSize * 2, first + count * 2); k += 2)
        for (let j = k * 8; j < k * 8 + 8; j += 4) {
          const r = tree[j + 3] * 1.08 + 0.001
          lx = Math.min(lx, tree[j] - r)
          ly = Math.min(ly, tree[j + 1] - r)
          lz = Math.min(lz, tree[j + 2] - r)
          hx = Math.max(hx, tree[j] + r)
          hy = Math.max(hy, tree[j + 1] + r)
          hz = Math.max(hz, tree[j + 2] + r)
        }
      const radius = 0.5 * Math.hypot(hx - lx, hy - ly, hz - lz) + 0.045 * hy * hy
      result.push({ i, x: (lx + hx) * 0.5, y: (ly + hy) * 0.5 - 0.02, z: (lz + hz) * 0.5, radius })
    }
    return result
  })
}

export function boughIndex(skeleton?: Float32Array) {
  const profiles = skeleton && sections(skeleton)
  return (land: Land, trees: Float32Array, pose: Pose, receives?: ReceiverVolume) => {
    if (!profiles || trees.length === 0) return { all: new Float32Array(), visible: 0 }
    const visible: number[] = [],
      remainder: number[] = []
    const ca = Math.cos(pose.yaw),
      sa = Math.sin(pose.yaw),
      cp = Math.cos(pose.pitch),
      sp = Math.sin(pose.pitch)
    const ty = Math.tan(meadow.fov * 0.5),
      tx = (ty * 16) / 9,
      ex = Math.hypot(1, tx),
      ey = Math.hypot(1, ty)
    const eye = land.height(pose.x, pose.z) + pose.height
    for (let j = 0; j < trees.length; j += 4) {
      const x = trees[j],
        z = trees[j + 1],
        height = trees[j + 2],
        type = trees[j + 3]
      const dx = x - pose.x,
        dz = z - pose.z
      if (dx * dx + dz * dz > (lastBough + 0.78 * height + 0.21) ** 2) continue
      const dy = land.height(pose.x + dx, pose.z + dz) - eye
      if (dy > 0.11 * height + lastBough || dy < -1.14 * height - lastBough) continue
      const seed = type % 1
      const co = Math.cos(seed * 6.283),
        si = Math.sin(seed * 6.283)
      const width = height * (0.84 + 0.38 * ((seed * 31) % 1))
      for (const b of profiles[Math.floor(type)]) {
        const u = dx + width * (co * b.x - si * b.z)
        const v = dz + width * (co * b.z + si * b.x)
        const y = dy + height * b.y
        const r = b.radius * Math.max(width, height) + 0.19
        if (u * u + v * v + y * y > (lastBough + r) ** 2) continue
        const f = sa * u + ca * v,
          d = cp * f + sp * y
        const off =
          Math.abs(ca * u - sa * v) > d * tx + r * ex || Math.abs(y * cp - f * sp) > d * ty + r * ey
        if (off && receives && !receives(u, y, v, r)) continue
        const group = off ? remainder : visible
        group.push(x, z, height, type, b.i, 0, 0, 0)
      }
    }
    const all = new Float32Array(visible.length + remainder.length)
    if (all.length > 8 * jointCapacity) throw Error('Near bough capacity exceeded')
    all.set(visible)
    all.set(remainder, visible.length)
    return { all, visible: visible.length / 8 }
  }
}
