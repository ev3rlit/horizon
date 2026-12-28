import { fromSurvey, toSurvey, maxShift, mapStretch } from './watershed'
import type { Pose } from './camera'
import { extent, type Land } from './land'
import { meadow } from './planting'

const tile = 32,
  side = extent / tile
export const stride = 16
export const radius = 2050
const extentPad = Math.ceil((mapStretch * tile) / Math.sqrt(2)) + 4
const reach = Math.ceil((radius + maxShift + extentPad) / tile) + 1
export const horizonCapacity = (2 * reach + 1) ** 2 * 5

// Sweep near rows before distant rows on the dominant axis, for both
// understory and crowns. An orthogonal signed pair visits every cell exactly
// once. No per-cell sorting, new random seeds or change in sampling density.
export function forwardGrid(sinYaw: number, cosYaw: number) {
  const x = sinYaw < 0 ? -1 : 1
  const z = cosYaw < 0 ? -1 : 1
  return Math.abs(cosYaw) >= Math.abs(sinYaw)
    ? { rowX: 0, rowZ: z, colX: x, colZ: 0 }
    : { rowX: x, rowZ: 0, colX: 0, colZ: z }
}

// Spatially contiguous tree records let a view submit short ranges instead of
// re-uploading every visible tree when the eye changes cells. Each range also
// records the translation of the surrounding survey repeat.
export function directory(trees: Float32Array) {
  const bins = Array.from({ length: side * side }, () => [] as number[])
  for (let i = 0; i < trees.length; i += 4) {
    const x = Math.floor((trees[i] + extent / 2) / tile),
      z = Math.floor((trees[i + 1] + extent / 2) / tile)
    bins[z * side + x].push(i)
  }
  const sorted = new Float32Array(trees.length)
  const first = new Uint32Array(bins.length + 1)
  let at = 0
  for (const [n, ids] of bins.entries()) {
    first[n] = at / 4
    for (const i of ids) {
      sorted.set(trees.subarray(i, i + 4), at)
      at += 4
    }
  }
  first[bins.length] = at / 4
  return { sorted, first }
}

type StandDirectory = ReturnType<typeof directory>
type Visit = (x: number, z: number, height: number, species: number) => void
// Query the same chart bins the distant draw uses. Include the whole
// deformed footprint, unwrap each bin, then visit the roots in world space.
export function neighbourhood(
  { first, sorted }: StandDirectory,
  x: number,
  z: number,
  r: number,
  visit: Visit,
) {
  const { u, v } = toSurvey(x, z),
    span = mapStretch * r + 0.01
  const i1 = Math.floor((u + span) / tile),
    j1 = Math.floor((v + span) / tile)
  for (let j = Math.floor((v - span) / tile); j <= j1; j++) {
    const dz = Math.floor((j + side / 2) / side) * extent
    const row = ((j + side / 2) & (side - 1)) * side
    for (let i = Math.floor((u - span) / tile); i <= i1; i++) {
      const dx = Math.floor((i + side / 2) / side) * extent
      const bin = row + ((i + side / 2) & (side - 1))
      for (let k = first[bin] * 4; k < first[bin + 1] * 4; k += 4) {
        const root = fromSurvey(sorted[k] + dx, sorted[k + 1] + dz)
        const wx = Math.fround(root.x),
          wz = Math.fround(root.z)
        if (Math.abs(wx - x) <= r && Math.abs(wz - z) <= r) visit(wx, wz, sorted[k + 2], sorted[k + 3])
      }
    }
  }
}
export function horizon(land: Land, { first, sorted } = directory(land.trees)) {
  // No cache invalidation on a camera cut. The tags include the absolute
  // sheet coordinates. A toroidal slot can never stand for another repeat.
  const centres = new Float64Array(256 * 256 * 5).fill(NaN)
  let previous = '',
    blocks = new Float32Array(0)
  let candidates = 0
  function update(p: Pose) {
    // Quantisation only expands the conservative frustum. Vertex placement
    // still follows the exact camera and uses the same roots as the near draw.
    const x = Math.round(p.x / 5) * 5,
      z = Math.round(p.z / 5) * 5
    const elevation = Math.round((land.height(p.x, p.z) + p.height) / 5) * 5
    const pitch = Math.round(p.pitch * 50) / 50,
      yaw = Math.round(p.yaw * 50) / 50
    const key = [x, z, elevation, pitch, yaw].join(',')
    if (key === previous) return blocks
    previous = key
    const ca = Math.cos(yaw),
      sa = Math.sin(yaw),
      cp = Math.cos(pitch),
      sp = Math.sin(pitch)
    const f = Math.tan(meadow.fov / 2 + 0.024)
    const px = Math.floor(x / tile),
      pz = Math.floor(z / tile)
    const cells: number[] = []
    candidates = 0
    const { rowX, rowZ, colX, colZ } = forwardGrid(sa, ca)
    for (let row = -reach; row <= reach; row++)
      for (let col = -reach; col <= reach; col++) {
        const i = px + row * rowX + col * colX
        const j = pz + row * rowZ + col * colZ
        const u = Math.floor((i + side / 2) / side),
          v = Math.floor((j + side / 2) / side)
        const bin = (j + side / 2 - v * side) * side + i + side / 2 - u * side
        const start = first[bin],
          end = first[bin + 1]
        if (start === end) continue
        const at = ((i & 255) + 256 * (j & 255)) * 5
        if (centres[at] !== i || centres[at + 1] !== j) {
          const mid = fromSurvey((i + 0.5) * tile, (j + 0.5) * tile)
          centres[at] = i
          centres[at + 1] = j
          centres[at + 2] = mid.x
          centres[at + 3] = mid.z
          centres[at + 4] = land.height(mid.x, mid.z) + 7
        }
        const dx = centres[at + 2] - x,
          dz = centres[at + 3] - z
        if (dx * dx + dz * dz > (radius + extentPad) ** 2) continue
        const dy = centres[at + 4] - elevation
        const along = sa * dx + ca * dz
        const front = along * cp + dy * sp
        if (Math.abs(ca * dx - sa * dz) > (front * f * 16) / 9 + 84) continue
        if (Math.abs(dy * cp - along * sp) > front * f + 70) continue
        for (let k = start; k < end; k += stride)
          cells.push(k, Math.min(stride, end - k), u * extent, v * extent)
        candidates += end - start
      }
    blocks = new Float32Array(cells)
    return blocks
  }
  return { sorted, update, candidates: () => candidates }
}
