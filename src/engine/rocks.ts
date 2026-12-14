import { adaptiveHeight, type Ground } from './adaptive.js'
import { trailField } from './trail.js'
import type { World, Vec3 } from './world.js'
import { hash, noise } from './terrain.js'
import { mix } from './time.js'

export type Boulder = {
  id: string
  center: Vec3
  scale: Vec3
  yaw: number
  tilt: number
  support?: Vec3
}

// Find a triangle on the non-uniform height grid. Use the exact same diagonal
// as terrainMesh, including in coarse regions, instead of bilinear filtering.
export function surfaceAt(mesh: Ground, x: number, z: number, faceIds?: [number, number, number]) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('지형 좌표를 확인하세요.')
  if (mesh.branches) return adaptiveHeight(mesh, x, z, faceIds)
  const p = mesh.positions
  const row = Math.sqrt(p.length / 3)
  function locate(coordinate: number, stride: number, axis: number) {
    let lo = 0,
      hi = row - 1
    const at = (i: number) => p[i * stride + axis]
    if (coordinate < at(lo) || coordinate > at(hi)) throw new RangeError('지형 범위를 벗어났습니다.')
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1
      if (coordinate < at(mid)) hi = mid
      else lo = mid
    }
    return [lo, (coordinate - at(lo)) / (at(hi) - at(lo))]
  }
  const [ix, u] = locate(x, 3, 0),
    [iz, v] = locate(z, row * 3, 2)
  const a = (iz * row + ix) * 3 + 1
  if (faceIds) {
    const k = iz * row + ix
    faceIds[0] = u + v <= 1 ? k : k + 1
    faceIds[1] = k + row
    faceIds[2] = u + v <= 1 ? k + 1 : k + row + 1
  }
  const tl = p[a],
    tr = p[a + 3],
    bl = p[a + row * 3],
    br = p[a + row * 3 + 3]
  return u + v <= 1 ? tl + (tr - tl) * u + (bl - tl) * v : br + (bl - br) * (1 - u) + (tr - br) * (1 - v)
}

// A point inspection uses exactly the face returned by the height query.
// Its longest plan-view edge measures mesh density, not DEM accuracy.
export function terrainProbe(mesh: Ground, x: number, z: number) {
  const ids: [number, number, number] = [0, 0, 0]
  const bed = surfaceAt(mesh, x, z, ids)
  const p = mesh.positions
  const vertices = ids.map((i): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]])
  const [a, b, c] = vertices
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2]
  const ux = c[0] - a[0],
    uy = c[1] - a[1],
    uz = c[2] - a[2]
  const nx = dy * uz - dz * uy,
    ny = dz * ux - dx * uz,
    nz = dx * uy - dy * ux
  const slope = (Math.atan2(Math.hypot(nx, nz), Math.abs(ny)) * 180) / Math.PI
  const span = Math.max(Math.hypot(dx, dz), Math.hypot(ux, uz), Math.hypot(ux - dx, uz - dz))
  return { bed, vertices, slope, span }
}
export function faceFields(mesh: Ground, face: Vec3, x: number, z: number) {
  const p = mesh.positions
  const [a, b, c] = face
  const dx = p[3 * b] - p[3 * a],
    dz = p[3 * b + 2] - p[3 * a + 2]
  const ex = p[3 * c] - p[3 * a],
    ez = p[3 * c + 2] - p[3 * a + 2]
  const px = x - p[3 * a],
    pz = z - p[3 * a + 2]
  const det = dx * ez - ex * dz
  const u = (px * ez - ex * pz) / det,
    v = (dx * pz - px * dz) / det
  const sample = (values: Float32Array) => (1 - u - v) * values[a] + u * values[b] + v * values[c]
  return { sample }
}
// Estimate a support plane from the footprint, not a single small face.
// Follow the slope but cap the inclination at steep bedrock steps. A block
// spanning a convex shoulder settles farther into the underlying sand.
function seat(terrain: Ground, x: number, z: number, y: number, width: number, height: number) {
  const r = width * 0.38
  const sample = (dx: number, dz: number) =>
    surfaceAt(
      terrain,
      Math.max(-16000, Math.min(16000, x + dx)),
      Math.max(-16000, Math.min(16000, z + dz)),
    )
  const east = sample(r, 0),
    west = sample(-r, 0),
    south = sample(0, r),
    north = sample(0, -r)
  const dx = (west - east) / (2 * r),
    dz = (north - south) / (2 * r)
  const up = Math.max(1, Math.hypot(dx, dz) / 0.86)
  const len = Math.hypot(dx, up, dz)
  const support: Vec3 = [dx / len, up / len, dz / len]
  const hollow = Math.max(0, y - Math.min((east + west) / 2, (north + south) / 2))
  return { support, sink: Math.min(height * 0.2, hollow * 0.72) }
}

export function scatter(world: World, terrain: Ground) {
  const stones: Boulder[] = []
  const line = world.terrain.elevation?.trail
  const trail = line && trailField(line)
  const tundra = !!world.terrain.elevation
  for (const field of world.rocks ?? []) {
    let salt = world.seed
    for (const c of field.id) salt = Math.imul(salt ^ c.charCodeAt(0), 16777619)
    for (let i = 0; i < field.count; i++) {
      const r = (lane: number) => hash(i, lane, salt)
      const phi = 2 * Math.PI * r(0)
      const distance = field.radius * Math.sqrt(r(1))
      const x = field.center[0] + distance * Math.cos(phi)
      const z = field.center[1] + distance * Math.sin(phi)
      if (Math.max(Math.abs(x), Math.abs(z)) > 16000) continue
      const y = surfaceAt(terrain, x, z)
      const width = mix(field.size[0], field.size[1], r(2) ** 3.7)
      if (trail) {
        const room = trail.width * 0.48 + width * 0.69
        if (trail.distance(x, z, room) < room) continue
      }
      if (tundra) {
        const scale = 5 * field.size[1]
        const grouping =
          noise(x / scale, z / scale, salt + 8) * 0.64 +
          noise((3 * x) / scale, (3 * z) / scale, salt + 9) * 0.36
        if (grouping < 0.2 + 0.39 * r(7)) continue
      }
      const height = width * (tundra ? 0.33 + 0.51 * r(3) : 0.35 + 0.63 * r(3))
      const bed =
        world.terrain.elevation?.dunes?.transport && width >= 0.38
          ? seat(terrain, x, z, y, width, height)
          : undefined
      const level = bed
        ? y - height * (0.162 - 0.11 * r(8)) - bed.sink
        : y + height * (tundra ? 0.2 * r(8) - 0.17 : 0.08)
      stones.push({
        ...(bed ? { support: bed.support } : {}),
        id: field.id + '/' + i,
        center: [x, level, z],
        scale: [width, height, width * (0.5 + 0.55 * r(4))],
        yaw: r(5) * 2 * Math.PI,
        tilt: (r(6) * 0.81 - 0.405) * (bed ? 0.31 : 1),
      })
    }
  }
  return stones
}
