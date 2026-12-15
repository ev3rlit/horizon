import type { Ground } from './adaptive.js'
import type { World } from './world.js'
import { hash, noise } from './terrain.js'
import { smooth } from './time.js'
import { surfaceAt, faceFields } from './rocks.js'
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
export function groundCover(world: World, mesh: Ground, anticipate = false) {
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
  return coverTiles(count, anticipate, build)
}

// A separate candidate lattice for centimetre-scale gravel. A density
// edit changes a rejection threshold, never the coordinates of survivors.
// Rows contain x, bed, z, diameter, normal x/y and z/y, yaw and aspect.
export function pebbleCover(world: World, mesh: Ground, anticipate = false) {
  const density = world.terrain.elevation?.piedmont?.pebbles ?? world.terrain.ledges?.pebbles ?? 0
  if (!density || !(mesh.piedmont || world.terrain.ledges)) return
  const weights = mesh.piedmont?.weights
  const count = 20
  const path = world.terrain.elevation?.trail
  const trail = path && trailField(path)
  const seed = world.seed ^ 0x1805e3f7
  const face: [number, number, number] = [0, 0, 0]
  const p = mesh.positions
  function build(tile: Patch, x: number, z: number) {
    tile.x = x
    tile.z = z
    tile.used = 0
    if (x * step < -16000 || (x + 1) * step > 16000 || z * step < -16000 || (z + 1) * step > 16000)
      return
    const out = tile.data
    let k = 0
    for (let j = z * count; j < (z + 1) * count; j++)
      for (let i = x * count; i < (x + 1) * count; i++) {
        const draw = hash(i, j, seed)
        if (draw >= density / 25) continue
        const u = Math.fround(((i + hash(i, j, seed + 1)) * step) / count)
        const v = Math.fround(((j + hash(i, j, seed + 2)) * step) / count)
        const vein = noise(u * 0.27 + v * 0.39, v * 0.96, seed + 3)
        const cluster = noise(u * 1.95, v * 2.21, seed + 4)
        const probability = (density / 25) * smooth(0.155, 0.555, vein * 0.69 + cluster * 0.31)
        if (draw >= probability) continue
        if (weights && trail && trail.distance(u, v, trail.width) < trail.width * 0.48) continue
        const y = surfaceAt(mesh, u, v, face)
        if (y <= (world.water?.level ?? -Infinity)) continue
        if (weights) {
          const { sample } = faceFields(mesh, face, u, v)
          const gravel = sample(weights, 4, 1)
          const retention =
            0.009 + 0.99 * gravel + 0.09 * sample(weights, 4, 2) + 0.16 * sample(weights, 4)
          if (draw >= probability * retention) continue
        } else {
          // Scree settles in patches. Leave the grassy banks mostly
          // intact, with finer material on the worn centre of a path.
          const band = noise(u * 0.18, v * 0.18, seed + 9)
          const track = trail
            ? 1 -
              smooth(trail.width * 0.29, trail.width * 1.51, trail.distance(u, v, trail.width * 1.51))
            : 0
          const yieldRate = (0.15 + 0.84 * smooth(0.31, 0.67, band)) * (trail ? 0.26 + 0.74 * track : 1)
          if (draw >= probability * yieldRate) continue
        }
        const a = face[0] * 3,
          b = face[1] * 3,
          c = face[2] * 3
        const dx = p[b] - p[a],
          dy = p[b + 1] - p[a + 1],
          dz = p[b + 2] - p[a + 2]
        const ex = p[c] - p[a],
          ey = p[c + 1] - p[a + 1],
          ez = p[c + 2] - p[a + 2]
        const ny = dz * ex - dx * ez
        const sx = (dy * ez - dz * ey) / ny,
          sz = (dx * ey - dy * ex) / ny
        if (sx * sx + sz * sz > 0.49) continue
        // A surface with more clasts need not have larger clasts.
        // Vary the upper tail by patch, independently of the coverage.
        const bed = noise(u / 13 + v / 23, v / 8, seed + 8)
        const size = weights
          ? 0.027 + hash(i, j, seed + 5) ** 2.32 * (0.075 + 0.062 * bed)
          : 0.025 + hash(i, j, seed + 5) ** 3.36 * (trail ? 0.061 : 0.085 + 0.119 * bed)
        out[k++] = u
        out[k++] = y
        out[k++] = v
        out[k++] = size
        out[k++] = sx
        out[k++] = sz
        out[k++] = hash(i, j, seed + 6) * 2 * Math.PI
        out[k++] = hash(i, j, seed + 7)
      }
    tile.used = k
  }
  return coverTiles(count, anticipate, build)
}

function coverTiles(
  count: number,
  anticipate: boolean,
  build: (tile: Patch, x: number, z: number) => void,
) {
  const size = count * count * coverStride
  const empty = (): Patch => ({
    x: Infinity,
    z: Infinity,
    used: 0,
    data: new Float32Array(size),
  })
  const tiles = Array.from({ length: side * side }, empty)
  // Two leading strips and the new diagonal corner. Sparse fields cost
  // less to rebuild on a crossing than to keep a second cache.
  const spare = Array.from({ length: anticipate && count >= 12 ? side * 2 + 1 : 0 }, empty)
  const values = new Float32Array(size * tiles.length)
  let cx = NaN,
    cz = NaN,
    used = 0,
    updates = 0,
    lastX = NaN,
    lastZ = NaN
  let staged = 0,
    hits = 0
  function cached(x: number, z: number) {
    for (let j = 0; j < spare.length; j++) if (spare[j].x === x && spare[j].z === z) return j
    return -1
  }
  // Predict only the neighbours of this 4 m cell. No elapsed time or
  // previous samples enter build(). A turn or a seek may waste CPU work,
  // but can never change a root, its order, or the visible range.
  function prepare(x: number, z: number, dx: number, dz: number) {
    const incoming = (p: number, d: number, cell: number) =>
      Math.abs(d) < 1e-5 ? Infinity : ((cell + (d > 0 ? 1 : 0)) * step - p) / d
    const tx = incoming(x, dx, cx),
      tz = incoming(z, dz, cz)
    if (Math.min(tx, tz) > 22) return
    const column = tx <= 22 ? cx + (rim + 1) * Math.sign(dx) : NaN
    const row = tz <= 22 ? cz + (rim + 1) * Math.sign(dz) : NaN
    const stage = (u: number, v: number) => {
      if (cached(u, v) >= 0) return false
      for (const tile of spare) {
        // Preserve every ready member of the two candidate strips.
        if (
          (tile.x === column && (Math.abs(tile.z - cz) <= rim || tile.z === row)) ||
          (tile.z === row && Math.abs(tile.x - cx) <= rim)
        )
          continue
        build(tile, u, v)
        staged++
        return true
      }
      return false
    }
    const strip = (vertical: boolean) => {
      if (!Number.isFinite(vertical ? column : row)) return false
      for (let i = -rim; i <= rim; i++)
        if (vertical ? stage(column, cz + i) : stage(cx + i, row)) return true
      return false
    }
    if (strip(tx <= tz) || strip(tx > tz)) return
    if (Number.isFinite(column) && Number.isFinite(row)) stage(column, row)
  }
  return {
    values,
    get count() {
      return used / coverStride
    },
    get builds() {
      return updates
    },
    get staged() {
      return staged
    },
    get hits() {
      return hits
    },
    get stagingBytes() {
      return size * spare.length * Float32Array.BYTES_PER_ELEMENT
    },
    update(x: number, z: number) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('지표 좌표를 확인하세요.')
      // Avoid looping on huge camera coordinates. Outside the survey the
      // same empty row suffices, even after a long free-camera flight.
      const bound = 16000 / step + rim + 1
      const u = Math.max(-bound, Math.min(bound, Math.floor(x / step)))
      const v = Math.max(-bound, Math.min(bound, Math.floor(z / step)))
      const dx = x - lastX,
        dz = z - lastZ
      lastX = x
      lastZ = z
      if (u === cx && v === cz) {
        if (spare.length && Math.max(Math.abs(x), Math.abs(z)) <= 16000) prepare(x, z, dx, dz)
        return false
      }
      cx = u
      cz = v
      used = updates = 0
      for (let b = v - rim; b <= v + rim; b++)
        for (let a = u - rim; a <= u + rim; a++) {
          const index = wrap(a) + side * wrap(b)
          let tile = tiles[index]
          if (tile.x !== a || tile.z !== b) {
            const j = cached(a, b)
            if (j >= 0) {
              const ready = spare[j]
              spare[j] = tile
              tile = tiles[index] = ready
              hits++
            } else {
              build(tile, a, b)
              updates++
            }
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
