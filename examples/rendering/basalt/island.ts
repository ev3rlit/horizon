import { farSurface } from '@everlight/rendering/features'
import { lookAt, type Camera } from '@everlight/rendering/host'

// Metres. +z means inland to seaward, +x points along the beach.
export const coast = { seed: 22539, span: 512, side: 1024, tile: 8, shoots: 7, blades: 62 } as const
export const { white } = farSurface
export const clamp = (a: number, l = 0, h = 1) => Math.min(h, Math.max(l, a))
const smooth = (t: number) => t * t * (3 - 2 * t)
function noise(x: number, z: number, seed: number) {
  const a = Math.floor(x),
    b = Math.floor(z)
  const u = smooth(x - a),
    v = smooth(z - b)
  return (
    (white(a, b, seed) * (1 - u) + white(a + 1, b, seed) * u) * (1 - v) +
    (white(a, b + 1, seed) * (1 - u) + white(a + 1, b + 1, seed) * u) * v
  )
}
export function path(z: number) {
  return 1.55 * Math.sin(z * 0.24) - 2.3 * Math.sin(z * 0.09) + 0.09 * z
}

const { side, tile } = coast
const block = coast.span / tile
const at = (x: number, z: number) =>
  clamp(Math.floor(2 * x) + side / 2, 0, side - 1) +
  clamp(Math.floor(2 * z) + side / 2, 0, side - 1) * side
export type Patch = { x: number; z: number; rocks: Float32Array; roots: Float32Array }
export function survey(seed: number = coast.seed) {
  const n = (x: number, z: number, wavelength: number) =>
    noise(x / wavelength, z / wavelength, seed) - 0.5
  const y = new Float32Array(side * side)
  const grass = new Float32Array(y.length)
  const cast = new Float32Array(y.length)
  const scree = new Float32Array(y.length)
  const samples = new Uint8Array(y.length * 4)
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const x = (i - side / 2) * 0.5,
        z = (j - side / 2) * 0.5
      const k = j * side + i
      const shore =
        Math.hypot((x + 32) * 0.91, z + 65) + 27 * n(x, z, 52) + 9 * n(x, z, 11) + 3.5 * n(x, z, 3)
      const cape = 26 * Math.cos(0.036 * x + 0.5) - 35 * Math.sin(0.023 * x + 0.95)
      const edge = 152 - shore + cape * smooth(clamp((z + 47) / 70))
      const rock = n(x + 11, z - 3, 9) * 0.68 + n(x, z, 24) * 0.76 + 0.38 * n(x, z, 3.5)
      const track = Math.abs(x - path(z)) + 0.34 * n(x, z, 1.5)
      const worn =
        smooth(clamp((0.78 - track) / 0.34)) *
        smooth(clamp((40 - z) * 0.1)) *
        smooth(clamp((z + 18) * 0.1))
      const ridge = 12.5 * Math.exp(-(((z - 7 + 0.19 * x) / 32) ** 2))
      const bluff = 15 * Math.exp(-(((x + 64) / 30) ** 2 + ((z - 28) / 51) ** 2))
      const roll = 6 * n(x, z, 48) + 1.69 * n(x, z, 11) + 0.37 * n(x, z, 4) + 0.09 * n(x, z, 1.8)
      const hills = 15 + ridge + bluff + roll + 0.6 * Math.sin(x * 0.16) - worn * 0.11
      const fade = smooth(clamp((edge + 4) / 12))
      const h = -5 + (hills + 5) * fade
      y[k] = cast[k] = Math.round(h * 256) / 256
      grass[k] =
        smooth(clamp((edge - 5) / 5)) *
        (1 - worn) *
        clamp(0.87 - rock * 0.83 + n(x - 7, z + 13, 3) * 0.39)
      scree[k] = clamp(0.02 + rock * 0.75 + 0.65 * (1 - fade))
    }
  function height(x: number, z: number) {
    const a = at(x, z),
      u = 2 * x - Math.floor(2 * x),
      v = 2 * z - Math.floor(2 * z)
    if (a >= y.length - side - 1 || a % side === side - 1) return y[a]
    return (1 - v) * (y[a] * (1 - u) + y[a + 1] * u) + v * (y[a + side] * (1 - u) + y[a + side + 1] * u)
  }

  // Broken spires straddle the pass. Each centre also casts broken plates
  // around its foot. The giant blocks use exactly the same rock mesh.
  const gate = [
    [-2.7, 3.2, 1.31, 1.68],
    [-3.7, 4.8, 1.14, 2.55],
    [-2.1, 4.6, 0.7, 2.1],
    [-4.3, 2.8, 0.85, 1.37],
    [3.28, 5.6, 1.23, 1.29],
    [4.4, 6.3, 1.13, 2.05],
    [2.44, 4.6, 0.69, 1.26],
    [5.18, 4.55, 1.44, 1.04],
    [-1.73, 2.28, 0.53, 1.31],
    [1.56, 2.18, 0.49, 0.92],
    [-5, 11, 1.27, 1.44],
    [-6, 12, 1.37, 1.79],
    [7, 13, 1.54, 1.16],
    [-9, 17, 1.3, 2.14],
    [8, 15, 1.32, 1.55],
    [-4.28, 17.62, 1.06, 1.36],
    [-5.7, 18.4, 1.32, 1.42],
    [-6.1, 17.7, 0.93, 1.73],
    [-3.9, 18.65, 0.79, 1.49],
    [-5.7, 20.1, 1.09, 1.55],
    [-6.9, 21, 1.07, 1.44],
    [3.94, 19.9, 1.18, 1.27],
    [5.12, 20.34, 1.17, 1.4],
    [5.89, 21.5, 1.3, 1.52],
    [4.61, 19.3, 0.95, 1.38],
    [3.17, 20.2, 0.79, 1.39],
    [4, 21.4, 0.91, 1.57],
    [-8.8, 32, 1.68, 1.86],
    [-7.48, 31.4, 1.12, 2.01],
    [-10.47, 31.72, 1.4, 1.47],
    [-9.3, 30.1, 1.12, 1.14],
    [-13.8, 29.7, 1.81, 1.47],
    [-14.5, 26.1, 1.04, 1.62],
  ]
  const chunks: Patch[] = []
  let rockCount = 0,
    clumps = 0
  for (let j = -block / 2; j < block / 2; j++)
    for (let i = -block / 2; i < block / 2; i++) {
      const rocks: number[] = []
      function place(x: number, z: number, r: number, aspect: number, key: number, h = height(x, z)) {
        rocks.push(
          x,
          h,
          z,
          r,
          aspect,
          0.62 + white(key, 2, seed) * 0.52,
          white(key, 3, seed),
          white(key, 4, seed),
        )
        const reach = Math.ceil(2 * r)
        for (let b = -reach; b <= reach; b++)
          for (let a = -reach; a <= reach; a++) {
            const k = at(x + a * 0.5, z + b * 0.5)
            const d = (a * a + b * b) / Math.max(1, 4 * r * r)
            if (d > 1.32) continue
            cast[k] = Math.max(cast[k], h + r * aspect * (1 - 0.52 * d))
            if (r > 0.18) grass[k] *= smooth(clamp((d - 0.42) * 1.36))
          }
      }
      gate.forEach(([x, z, r, ratio], k) => {
        if (Math.floor(x / tile) !== i || Math.floor(z / tile) !== j) return
        place(x, z, r, ratio, k + 41)
        // Adjacent fractured columns intersect the large joint at its shoulder.
        // Smaller spalls settle at ground level around that same fracture.
        for (let s = 0; s < 9; s++) {
          const key = seed + 1024 * k + s
          const angle = 2.4 * s + white(k, 0, seed) * 6.283
          const shoulder = s < 4
          const radius =
            r * (shoulder ? 0.28 + 0.16 * white(k, s, seed) : 0.12 + 0.26 * white(k, s, seed))
          const spread = r * (shoulder ? 0.55 : 1.02 + 0.57 * white(k, s, seed + 4))
          const px = x + Math.cos(angle) * spread,
            pz = z + Math.sin(angle) * spread
          if (Math.abs(px - path(pz)) < radius + 1.07) continue
          if (shoulder) {
            const top = r * ratio * (0.59 + 0.46 * white(k, s, seed + 7))
            place(px, pz, radius, (0.65 * top) / radius, key, height(x, z) + top * 0.35)
          } else place(px, pz, radius, 0.59 + 0.91 * white(k, s, seed + 11), key)
        }
      })
      for (let b = 0; b < 16; b++)
        for (let a = 0; a < 16; a++) {
          const cx = i * 16 + a,
            cz = j * 16 + b
          const w = (s: number) => white(cx, cz, seed + s)
          const x = (cx + w(11)) * 0.5,
            z = (cz + w(12)) * 0.5,
            k = at(x, z)
          if (y[k] < -1) continue
          const wall = y[k] < 13
          const track = Math.abs(x - path(z)) < 1.39 && z < 37 && z > -16
          // 25 cm to 2 m joints follow exposed lava. Small dark flakes remain
          // visible on the walking path and appear as ground roughness at range.
          const r = wall
            ? 0.34 + 1.21 * w(45)
            : 0.034 + 0.14 * w(43) ** 3 + (track ? 0 : Math.max(0, scree[k] - 0.07) * w(46) ** 3 * 3.85)
          const ratio = wall ? 0.97 + w(47) * 2.21 : 0.41 + w(48) * 1.16
          place(x, z, r, ratio, cz * side + cx)
          if (w(5) < 0.45)
            place(
              x + w(6) * 0.39,
              z - w(7) * 0.33,
              r * (0.25 + w(8) * 0.34),
              ratio * 0.84,
              cz * side + cx + side * side,
            )
        }
      rockCount += rocks.length / 8
      if (rocks.length)
        chunks.push({
          x: (i + 0.5) * tile,
          z: (j + 0.5) * tile,
          rocks: new Float32Array(rocks),
          roots: new Float32Array(),
        })
    }
  // Down-sun sweep at a 1:3 horizontal slope. This height envelope includes
  // off-camera occluders. Frustum selection can never erase a long shadow.
  for (let j = side - 2; j >= 0; j--)
    for (let i = 0; i < side - 1; i++) {
      const k = j * side + i
      cast[k] = Math.max(cast[k], cast[k + side + (j % 3 === 0 ? 1 : 0)] - 0.08)
    }
  for (let k = 0; k < y.length; k++) {
    const code = Math.round((y[k] + 16) * 256)
    samples[4 * k] = code >> 8
    samples[4 * k + 1] = code % 256
    samples[4 * k + 2] = Math.round(grass[k] * 255)
    samples[4 * k + 3] = Math.round(clamp((cast[k] - y[k]) / 6) * 255)
  }
  for (const patch of chunks) {
    const roots: number[] = []
    const x0 = (patch.x - 4) * 2,
      z0 = (patch.z - 4) * 2
    for (let b = 0; b < 16; b++)
      for (let a = 0; a < 16; a++) {
        const x = x0 + a,
          z = z0 + b
        const u = (x + white(x, z, seed + 2)) * 0.5,
          v = (z + white(x, z, seed + 3)) * 0.5
        const k = at(u, v)
        if (grass[k] < 0.12 || white(x, z, seed + 4) > grass[k] * 1.53) continue
        const s = white(x, z, seed + 5)
        const h = 0.97 + 0.5 * grass[k] + 0.41 * n(u + 31, v + 8, 5) + 0.25 * (s - 0.5)
        roots.push(
          u,
          height(u, v),
          v,
          h,
          s,
          clamp(0.46 + 0.98 * n(u + 3, v - 19, 9) + 0.48 * n(u - 5, v, 3) + 0.19 * (s - 0.5)),
          cast[k] - y[k],
          white(x, z, seed + 6),
        )
      }
    patch.roots = new Float32Array(roots)
    clumps += roots.length / 8
  }
  return { chunks, height, samples, rockCount, clumps, plumes: clumps * coast.shoots }
}
export type Island = ReturnType<typeof survey>

// The radius encloses both the uneven joints and their tilted tops.
// Only tall obstacles affect the eye. Gravel still allows walking and an
// elevated camera can cross the same outcrop without hitting an invisible wall.
export function footing(island: Island) {
  const index = new Map<number, Float32Array>()
  const key = (x: number, z: number) => Math.floor(x / tile) + block * Math.floor(z / tile)
  for (const cell of island.chunks) index.set(key(cell.x, cell.z), cell.rocks)
  function clear(x: number, z: number, eye: number) {
    const elevation = Math.max(0, island.height(x, z)) + eye
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const rocks = index.get(key(x + i * tile, z + j * tile))
        if (!rocks) continue
        for (let k = 0; k < rocks.length; k += 8) {
          const radius = rocks[k + 3]
          const top = rocks[k + 1] + radius * rocks[k + 4] * 1.08
          if (radius < 0.18 || elevation > top + 0.14) continue
          const dx = rocks[k] - x,
            dz = rocks[k + 2] - z
          if (dx * dx + dz * dz < (0.09 + radius * 1.31) ** 2) return false
        }
      }
    return true
  }
  // Bound every substep by the smallest blocker. Sliding on the free axis
  // keeps the winding pass traversable during fast, oblique approaches.
  function step(pose: Pose, dx: number, dz: number, dy: number) {
    if (dy) {
      const height = clamp(pose.height + dy, 0.41, 110)
      if (dy > 0 || clear(pose.x, pose.z, height)) pose.height = height
    }
    const steps = Math.ceil(Math.hypot(dx, dz) / 0.21)
    for (let k = 0; k < steps; k++) {
      const x = clamp(pose.x + dx / steps, -249, 249)
      if (dx && clear(x, pose.z, pose.height)) pose.x = x
      const z = clamp(pose.z + dz / steps, -249, 249)
      if (dz && clear(pose.x, z, pose.height)) pose.z = z
    }
  }
  return { clear, step }
}

export const views = [
  { label: '능선길', x: -0.87, z: 13.42, height: 1.86, yaw: 0.045, pitch: -0.109 },
  { label: '억새 이삭', x: -1.08, z: 8.7, height: 1.39, yaw: 0.14, pitch: -0.065 },
  { label: '해안 전경', x: 8, z: 15, height: 7.2, yaw: 0.03, pitch: -0.14 },
  { label: '고개 너머', x: 0, z: -5, height: 1.68, yaw: 0, pitch: 0.06 },
]
export type Pose = (typeof views)[number]
export function vantage(view: number, time = 0): Pose {
  if (view !== 4) return { ...(views[view - 1] ?? views[0]) }
  const t = 0.5 - 0.5 * Math.cos(((time % 48) * Math.PI) / 24)
  const z = -5 + 31 * t
  const x = path(z),
    heading = Math.atan((path(z + 4) - x) / 4)
  return {
    ...views[3],
    x,
    z,
    height: 1.71 + 2.82 * smooth(clamp((t - 0.46) * 2)),
    yaw: 0.13 + heading * 0.61,
    pitch: 0.062 - 0.215 * t,
  }
}
export function lens(pose: Pose, land: Island): Camera {
  const { x, z, height, yaw, pitch } = pose
  const position = [x, Math.max(0, land.height(x, z)) + height, -z] as const
  return {
    position,
    rotation: lookAt(position, [
      x + Math.sin(yaw) * Math.cos(pitch),
      position[1] + Math.sin(pitch),
      -z - Math.cos(yaw) * Math.cos(pitch),
    ]),
    near: 0.035,
    fov: 0.885,
  }
}
