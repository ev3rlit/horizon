import type { Ground } from './adaptive.js'
import type { World } from './world.js'
import { hash, noise } from './terrain.js'
import { smooth } from './time.js'
import { surfaceAt } from './rocks.js'
import { trailField } from './trail.js'

// The eye can stand anywhere within one tile. A centred 7x7 neighbourhood
// always covers the closed disc of radius 12 m. Both entering and leaving
// cells first touch the eye at or beyond the end of the shader's fade.
const step = 4
const rim = 3
const side = 2 * rim + 1
export const coverRange = step * rim
export const coverStride = 8
const samplesAcross = (density: number) => Math.ceil(Math.sqrt(density) * step)
export function coverCapacity({ groundCover }: Pick<World, 'groundCover'>) {
  return groundCover ? (samplesAcross(groundCover.density) * side) ** 2 : 0
}
const wrap = (cell: number) => ((cell % side) + side) % side

type Patch = {
  x: number
  z: number
  used: number
  data: Float32Array
}

// Pack one pose-independent local field. Coordinates are absolute metres
// on a fixed jittered lattice. Two cameras evaluating the same point see
// the same plant, even across a seek, a tile change or an origin change.
export function groundCover(world: World, mesh: Ground) {
  const settings = world.groundCover
  if (!settings) return
  const { density, height } = settings
  const root = world.terrain.elevation?.trail
  const wet = world.terrain.elevation?.biome === 'grassland'
  const path = root && trailField(root)
  const water = world.water?.level ?? -Infinity
  const salt = world.seed ^ 0xd410ade5
  const count = samplesAcross(density)
  const threshold = (density * step * step) / (count * count)
  const size = count * count * coverStride
  const tiles: Patch[] = Array.from({ length: side * side }, () => ({
    x: Infinity,
    z: Infinity,
    used: 0,
    data: new Float32Array(size),
  }))
  const values = new Float32Array(size * tiles.length)
  const face: [number, number, number] = [0, 0, 0]
  const p = mesh.positions
  function build(tile: Patch, x: number, z: number) {
    tile.x = x
    tile.z = z
    tile.used = 0
    if (x * step < -16000 || (x + 1) * step > 16000 || z * step < -16000 || (z + 1) * step > 16000)
      return
    const data = tile.data
    let k = 0
    for (let j = z * count; j < (z + 1) * count; j++)
      for (let i = x * count; i < (x + 1) * count; i++) {
        const u = ((i + hash(i, j, salt)) * step) / count
        const v = ((j + hash(i, j, salt + 1)) * step) / count
        const choice = hash(i, j, salt + 2)
        const broad = noise(u * 0.18, v * 0.18, salt + 3)
        const cluster = noise(u * 0.88, v * 0.88, salt + 4)
        const shelter = broad * 0.59 + cluster * 0.41
        const retain =
          threshold * (wet ? 0.31 + 0.69 * smooth(0.085, 0.468, shelter) : smooth(0.136, 0.489, shelter))
        if (choice >= retain) continue
        const verge = path ? path.distance(u, v, path.width) / path.width : 1
        if (verge < 0.38 + hash(i, j, salt + 5) * 0.19) continue
        const y = surfaceAt(mesh, u, v, face)
        if (y < water + 0.13) continue
        // Use the normal of the containing triangle, avoiding four more
        // bintree lookups for a symmetric finite difference on each blade.
        const a = face[0] * 3,
          b = face[1] * 3,
          c = face[2] * 3
        const dx = p[b] - p[a],
          dy = p[b + 1] - p[a + 1],
          dz = p[b + 2] - p[a + 2]
        const ex = p[c] - p[a],
          ey = p[c + 1] - p[a + 1],
          ez = p[c + 2] - p[a + 2]
        const nx = dy * ez - dz * ey,
          ny = dz * ex - dx * ez,
          nz = dx * ey - dy * ex
        const grade = (nx * nx + nz * nz) / (ny * ny)
        if (choice >= retain * (1 - smooth(0.18, 0.83, grade))) continue
        const scale =
          height *
          (0.386 + 0.768 * hash(i, j, salt + 6)) *
          (wet ? 0.465 + 1.036 * shelter : 0.65 + 0.67 * shelter) *
          (0.55 + 0.45 * smooth(0.4, 0.82, verge))
        const yaw = 2 * Math.PI * hash(i, j, salt + 7)
        const width = scale * (1.06 + 0.87 * hash(i, j, salt + 8))
        data[k++] = u
        data[k++] = y
        data[k++] = v
        data[k++] = scale
        data[k++] = Math.cos(yaw) * width
        data[k++] = Math.sin(yaw) * width
        data[k++] = shelter
        data[k++] = hash(i, j, salt + 9)
      }
    tile.used = k
  }
  let cx = NaN,
    cz = NaN,
    used = 0,
    updates = 0
  return {
    values,
    get count() {
      return used / coverStride
    },
    get builds() {
      return updates
    },
    update(x: number, z: number) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('풀밭 좌표를 확인하세요.')
      // Avoid looping on huge camera coordinates. Outside the survey the
      // same empty row suffices, even after a long free-camera flight.
      const bound = 16000 / step + rim + 1
      const u = Math.max(-bound, Math.min(bound, Math.floor(x / step)))
      const v = Math.max(-bound, Math.min(bound, Math.floor(z / step)))
      if (u === cx && v === cz) return false
      cx = u
      cz = v
      used = updates = 0
      for (let b = v - rim; b <= v + rim; b++)
        for (let a = u - rim; a <= u + rim; a++) {
          const tile = tiles[wrap(a) + side * wrap(b)]
          if (tile.x !== a || tile.z !== b) {
            build(tile, a, b)
            updates++
          }
          if (tile.used) {
            values.set(tile.data.subarray(0, tile.used), used)
            used += tile.used
          }
        }
      return true
    },
  }
}
