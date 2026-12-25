import { coastDeposits } from './coast.js'
import { trailAt } from './trail.js'
import { adaptiveHeight, type Ground } from './adaptive.js'
import type { World, Vec3 } from './world.js'
import { hash, noise } from './terrain.js'
import { mix, smooth, clamp } from './time.js'

export type Boulder = { id: string; center: Vec3; scale: Vec3; yaw: number; tilt: number }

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
  const { sample } = faceFields(mesh, ids, x, z)
  return {
    bed,
    vertices,
    slope,
    span,
    ...(mesh.shelter ? { shelter: sample(mesh.shelter) } : {}),
    ...(mesh.runoff ? { runoff: sample(mesh.runoff) } : {}),
    ...(mesh.windShadow ? { windShadow: sample(mesh.windShadow) } : {}),
  }
}
// Interpolate the same vertex fields seen by the fragment shader, using
// the face chosen by surfaceAt. The XZ projection is non-degenerate for
// both the indexed bintree and the grid's two triangle orientations.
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
  function gradient() {
    const dy = p[3 * b + 1] - p[3 * a + 1],
      ey = p[3 * c + 1] - p[3 * a + 1]
    return [(dy * ez - ey * dz) / det, (dx * ey - ex * dy) / det] as const
  }
  function grade() {
    const dy = p[3 * b + 1] - p[3 * a + 1],
      ey = p[3 * c + 1] - p[3 * a + 1]
    return Math.hypot(dy * ez - ey * dz, dx * ey - ex * dy) / Math.abs(det)
  }
  return { sample, grade, gradient }
}
export function talusSuitability(mesh: Ground, face: Vec3, x: number, z: number) {
  const { shelter, runoff } = mesh
  if (!shelter || !runoff) throw Error('너덜 퇴적에 필요한 지형 자료가 없습니다.')
  const { sample, grade } = faceFields(mesh, face, x, z)
  // Moderate slopes and protected, converging terrain retain more scree.
  const slope = grade()
  const rest = 1 - smooth(0.48, 1.05, slope)
  return clamp(
    0.1 +
      rest * (0.29 + 0.13 * smooth(0.04, 0.21, slope) + 0.36 * sample(shelter) + 0.55 * sample(runoff)),
  )
}
export function scatter(world: World, terrain: Ground) {
  if(world.terrain.profile==='coast')return coastDeposits(world,(x,z)=>surfaceAt(terrain,x,z))
  const stones: Boulder[] = []
  const surveyed = !!world.terrain.elevation
  for (const field of world.rocks ?? []) {
    const face: Vec3 | undefined = field.talusBias ? [0, 0, 0] : undefined
    let salt = world.seed
    for (const c of field.id) salt = Math.imul(salt ^ c.charCodeAt(0), 16777619)
    for (let i = 0; i < field.count; i++) {
      const r = (lane: number) => hash(i, lane, salt)
      const phi = 2 * Math.PI * r(0)
      const distance = field.radius * Math.sqrt(r(1))
      const x = field.center[0] + distance * Math.cos(phi)
      const z = field.center[1] + distance * Math.sin(phi)
      if (Math.max(Math.abs(x), Math.abs(z)) > 16000) continue
      const y = surfaceAt(terrain, x, z, face)
      // A separate lane only rejects candidates. Survivors keep their
      // original identity, location, orientation and dimensions.
      if (
        face &&
        field.talusBias &&
        r(9) < field.talusBias * (1 - talusSuitability(terrain, face, x, z))
      )
        continue
      if (field.shoreBias) {
        // Trap coarse shingle along the waterline. Keep the field's RNG
        // lanes stable when the shelf moves or water levels are edited.
        const bank = y - world.water!.level
        const width = Math.min(0.72, 0.21 + 0.51 * field.size[1])
        const hold = smooth(-0.49, -0.09, bank) * (1 - smooth(width * 0.45, width, bank))
        if (r(10) < field.shoreBias * (1 - hold)) continue
      }
      const width = mix(field.size[0], field.size[1], r(2) ** 3.7)
      const trail = world.terrain.elevation?.alpine?.trail
      if (trail) {
        const path = trailAt(trail, x, z)
        if (path && width > 0.18 && path.wear > 0.08) continue
        // Loose stones roll off the cut bank rather than clinging to it.
        if (path && face && faceFields(terrain, face, x, z).grade() > 0.84) continue
      }
      if (surveyed) {
        const scale = 5 * field.size[1]
        const grouping =
          noise(x / scale, z / scale, salt + 8) * 0.64 +
          noise((3 * x) / scale, (3 * z) / scale, salt + 9) * 0.36
        if (grouping < 0.2 + 0.39 * r(7)) continue
      }
      const alpine = world.terrain.elevation?.alpine
      const height =
        width * (alpine ? 0.394 + 0.552 * r(3) : surveyed ? 0.33 + 0.51 * r(3) : 0.35 + 0.63 * r(3))
      // A wide tilted slab touching a convex crest only at the centre
      // looks suspended downhill. In glacial till the loose material holds
      // its lower edge. Sample the actual footing, not the DEM normal.
      let burial = 0
      if (alpine?.moraines?.length && face && width > 0.6) {
        const [dx, dz] = faceFields(terrain, face, x, z).gradient()
        const grade = Math.hypot(dx, dz)
        if (grade > 0.85) continue
        if (grade > 0.05) {
          const radius = (0.34 * width) / grade
          const toe = surfaceAt(
            terrain,
            clamp(x - dx * radius, -16000, 16000),
            clamp(z - dz * radius, -16000, 16000),
          )
          burial = Math.min(0.39 * height, Math.max(0, y - toe) * 0.88)
        }
      }
      const lift = alpine ? 0.239 * r(8) - 0.149 : surveyed ? 0.2 * r(8) - 0.17 : 0.08
      stones.push({
        id: field.id + '/' + i,
        center: [x, y + height * lift - burial, z],
        scale: [width, height, width * (0.5 + 0.55 * r(4))],
        yaw: r(5) * 2 * Math.PI,
        tilt: r(6) * 0.81 - 0.405,
      })
    }
  }
  return stones
}
