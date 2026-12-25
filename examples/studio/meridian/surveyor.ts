import { protectiveGear } from './suit-gear'
import type { V } from './world'
import { suitOcclusion } from './suit-light'
type Rod = (a: V, b: V, r: number, m: number) => void
type Bent = (
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  l: number,
  m: number,
  r: number,
) => void
const cross = ([a, b, c]: V, [x, y, z]: V): V => [b * z - c * y, c * x - a * z, a * y - b * x]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
function unit(v: V): V {
  const n = Math.hypot(...v)
  return [v[0] / n, v[1] / n, v[2] / n]
}
// A pressure garment in the operator's local frame, +Y up and -Z forward.
// The hundreds digit selects the body, helmet or instrument pose in WGSL.
export function buildSurveyor(vertices: number[], indices: number[], rod: Rod, box: Bent) {
  const start = vertices.length
  const firstIndex = indices.length
  const textile = 12,
    shell = 4,
    boot = 13,
    metal = 3,
    rubber = 2,
    trim = 1
  const gear = protectiveGear(vertices, indices, rod, box)
  const turn = Math.PI * 2
  type Cinch = [from: number, to: number, radius: number]
  // Sweep an elliptical cross section over an arbitrary segment. The radial
  // profile describes the padding, the smaller deformations are cloth folds.
  function sleeve(
    a: V,
    b: V,
    profile: number[][],
    mat: number,
    wrinkles = 0,
    aspect = 1,
    segments = 24,
    cinches: Cinch[] = [],
    numbered = false,
  ) {
    const dir = unit(sub(b, a))
    const v = unit(cross([1, 0, 0], dir)),
      u = cross(dir, v)
    const first = vertices.length / 7
    const rows = profile.length
    for (let j = 0; j < rows; j++) {
      const [t, r] = profile[j]
      for (let i = 0; i < segments; i++) {
        const theta = (turn * i) / segments
        const psi = theta + 13.3 * a[0] + 2.8 * a[1]
        const fold =
          (29.7 + 5.3 * Math.cos(8 * a[0] - a[1])) * t +
          4.48 * Math.sin(psi + t * 4.4) +
          2.64 * Math.cos(2 * psi + t) +
          1.2 * Math.sin(psi * 3 + 11 * t)
        const taper = Math.sin(Math.PI * t) ** 2
        const swell =
          1 +
          wrinkles *
            (0.031 * Math.cos(3 * psi) +
              taper *
                (0.067 * Math.sin(fold) +
                  0.032 * Math.cos(14.8 * t - psi * 4) +
                  0.024 * Math.sin(fold * 1.9)))
        // Webbing compresses the insulation. Constrain the peaks on either
        // side of a strap, allowing the fabric to billow between straps.
        let width = r * swell
        for (const [from, to, radius] of cinches) {
          const dist = Math.max(0, from - t, t - to)
          const weight = Math.min(1, Math.max(0, (0.088 - dist) / 0.057))
          width += (Math.min(width, radius) - width) * weight
        }
        const x = Math.cos(theta) * width,
          z = Math.sin(theta) * width * aspect
        for (let k = 0; k < 3; k++) vertices.push(a[k] + (b[k] - a[k]) * t + u[k] * x + v[k] * z)
        vertices.push(0, 1, 0, mat)
        if (j) {
          const m = first + j * segments + i,
            n = first + j * segments + ((i + 1) % segments)
          indices.push(m, n, n - segments, m, n - segments, m - segments)
        }
      }
    }
    const at = (j: number, i: number): V => {
      const k = 7 * (first + j * segments + ((i + segments) % segments))
      return [vertices[k], vertices[k + 1], vertices[k + 2]]
    }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < segments; i++) {
        const du = sub(at(j, i + 1), at(j, i - 1))
        const dv = sub(at(Math.min(j + 1, rows - 1), i), at(Math.max(j - 1, 0), i))
        const n = unit(cross(dv, du))
        const k = 7 * (first + j * segments + i)
        for (let h = 0; h < 3; h++) vertices[k + h + 3] = n[h]
      }
    if (mat === textile && rows === 33) {
      // Raised piping follows the displaced fabric so the seam breaks
      // across a crease without cutting straight through a folded sleeve.
      for (const i of [2, 13]) {
        for (let j = 2; j < rows - 3; j++) rod(at(j, i), at(j + 1, i), 0.00283, textile)
      }
      const cuff = b[1] > a[1] ? 5 : rows - 6
      for (let i = 0; i < segments; i++) rod(at(cuff, i), at(cuff, i + 1), 0.00262, textile)
      if (numbered) {
        // Binding around the sewn-on field number follows the actual
        // folds of the thigh, even at the four corners of the patch.
        for (const i of [16, 20]) {
          for (let j = 8; j < 20; j++) rod(at(j, i), at(j + 1, i), 0.0023, boot)
        }
        for (const j of [8, 20]) {
          for (let i = 16; i < 20; i++) rod(at(j, i), at(j, i + 1), 0.0023, boot)
        }
        for (let i = 16; i < 20; i++) rod(at(19, i), at(19, i + 1), 0.003, trim)
      }
    }
  }
  function pressure(
    a: V,
    b: V,
    r: number,
    s: number,
    fold: number,
    depth: number,
    cinches: Cinch[],
    numbered = false,
  ) {
    const shape = Array.from({ length: 33 }, (_, i) => {
      const t = i / 32
      return [
        t,
        (r + (s - r) * t) *
          (0.83 + 0.17 * Math.min(1, t * 11, 11 - t * 11) + 0.045 * Math.sin(t * Math.PI)),
      ]
    })
    sleeve(a, b, shape, textile, fold, depth, 24, cinches, numbered)
  }
  function oval(x: number, y: number, z: number, w: number, h: number, d: number, m: number) {
    const rows = w > 0.15 && y > 1.6 ? 48 : 18
    const shape = Array.from({ length: rows + 1 }, (_, i) => {
      const t = ((i + 0.034) * Math.PI) / (rows + 0.068)
      return [0.5 - 0.5 * Math.cos(t), w * Math.sin(t)]
    })
    sleeve([x, y - h, z], [x, y + h, z], shape, m, 0, d / w, rows === 48 ? 72 : 24)
  }
  function band(a: V, b: V, r: number, m: number) {
    sleeve(
      a,
      b,
      [
        [0, r * 0.89],
        [0.12, r],
        [0.88, r],
        [1, r * 0.91],
      ],
      m,
      0,
      1,
      20,
    )
  }
  for (const side of [-1, 1]) {
    const x = 0.167 * side - 0.019
    const z = 0.114 * side
    const ankle: V = [x, 0.161, z],
      knee: V = [0.145 * side - 0.018, 0.515, z * 0.68 - 0.055],
      hip: V = [0.114 * side - 0.007, 0.92, 0.018]
    const footStart = vertices.length
    gear.boot(x, z, side)
    const theta = side * 0.18 + 0.12
    for (let j = footStart; j < vertices.length; j += 7)
      for (const off of [0, 3]) {
        const u = vertices[j + off] - (off ? 0 : x),
          v = vertices[j + off + 2] - (off ? 0 : z)
        vertices[j + off] = Math.cos(theta) * u - Math.sin(theta) * v + (off ? 0 : x)
        vertices[j + off + 2] = Math.sin(theta) * u + Math.cos(theta) * v + (off ? 0 : z)
      }
    pressure(ankle, knee, 0.099, 0.101, 0.95, 1.035, [
      [0.09, 0.39, 0.087],
      [0.705, 0.787, 0.099],
    ])
    pressure(knee, hip, 0.113, 0.126, 0.84, 1.045, [[0.175, 0.26, 0.107]], side < 0)
    const sideX = knee[0],
      sideZ = knee[2]
    oval(sideX, 0.515, sideZ, 0.106, 0.105, 0.117, textile)
    // Floating patella shell, side hinges and the webbing above and
    // below the joint. Short elastic gaiters overlap the pressure boot.
    for (const sign of [-1, 1]) {
      const lower = sign < 0
      const pivot = lower ? ankle : hip
      const u = lower ? 0.224 : 0.187
      const onKnee = (t: number): V => [
        sideX + (pivot[0] - sideX) * t,
        0.515 + (pivot[1] - 0.515) * t,
        sideZ + (pivot[2] - sideZ) * t,
      ]
      band(onKnee(u), onKnee(u + 0.06), lower ? 0.112 : 0.122, boot)
      const attachment = onKnee(u + 0.03)
      box(
        attachment[0] + side * (lower ? 0.106 : 0.115),
        attachment[1],
        attachment[2] - 0.019,
        0.022,
        0.038,
        0.055,
        metal,
        0.005,
      )
      oval(sideX + sign * 0.083, 0.516, sideZ - 0.07, 0.018, 0.023, 0.019, metal)
      rod(
        [sideX + sign * 0.078, 0.517, sideZ - 0.088],
        [sideX + sign * 0.071, 0.513, sideZ - 0.121],
        0.012,
        rubber,
      )
    }
    oval(sideX, 0.51, sideZ - 0.087, 0.083, 0.091, 0.041, boot)
    box(sideX, 0.509, sideZ - 0.097, 0.143, 0.172, 0.062, boot, 0.03)
    box(sideX, 0.509, sideZ - 0.127, 0.109, 0.13, 0.024, metal, 0.011)
    box(sideX, 0.55, sideZ - 0.14, 0.069, 0.008, 0.004, trim, 0.0013)
    for (let k = 0; k < 3; k++)
      box(sideX, 0.478 + 0.032 * k, sideZ - 0.143, 0.086, 0.005, 0.005, boot, 0.002)
    for (const u of [-0.046, 0.046]) {
      oval(sideX + u, 0.457, sideZ - 0.14, 0.005, 0.005, 0.005, metal)
      oval(sideX + u, 0.558, sideZ - 0.14, 0.005, 0.005, 0.005, metal)
    }
    const gaiter = (y: number): V => {
      const u = (y - ankle[1]) / (knee[1] - ankle[1])
      return [x + u * (sideX - x), y, z + u * (sideZ - z)]
    }
    for (let k = 0; k < 3; k++) {
      const y = 0.242 + k * 0.017
      band(gaiter(y), gaiter(y + 0.012), 0.107 - 0.003 * k, textile)
    }
    band(gaiter(0.157), gaiter(0.204), 0.11, boot)
    band(gaiter(0.202), gaiter(0.226), 0.108, trim)
    band(gaiter(0.224), gaiter(0.238), 0.107, metal)
    const tx = side * 0.223 - 0.014,
      tz = sideZ * 0.46
    box(tx, 0.721, tz, 0.089, 0.2, 0.18, textile, 0.036)
    box(tx + 0.025 * side, 0.777, tz, 0.066, 0.082, 0.19, boot, 0.026)
    box(tx + 0.061 * side, 0.758, tz, 0.016, 0.047, 0.026, rubber, 0.006)
    for (const dz of [-0.055, 0.055])
      box(tx + 0.046 * side, 0.682, tz + dz, 0.008, 0.099, 0.015, metal, 0.003)
  }
  // Torso and utility waist
  oval(-0.008, 0.901, 0.009, 0.216, 0.13, 0.162, textile)
  sleeve(
    [-0.007, 0.842, 0.015],
    [0.009, 1.485, -0.031],
    [
      [0, 0.182],
      [0.09, 0.207],
      [0.16, 0.201],
      [0.21, 0.198],
      [0.28, 0.203],
      [0.34, 0.207],
      [0.41, 0.208],
      [0.48, 0.222],
      [0.56, 0.224],
      [0.62, 0.228],
      [0.7, 0.229],
      [0.78, 0.239],
      [0.86, 0.248],
      [0.936, 0.202],
      [1, 0.136],
    ],
    textile,
    0.373,
    0.811,
    32,
  )
  sleeve(
    [0, 0.936, 0],
    [0, 1.015, 0],
    [
      [0, 0.216],
      [0.09, 0.22],
      [0.95, 0.221],
      [1, 0.213],
    ],
    boot,
    0,
    0.864,
  )
  box(-0.012, 0.971, -0.193, 0.126, 0.068, 0.042, metal, 0.012)
  box(-0.012, 0.971, -0.219, 0.071, 0.036, 0.018, rubber, 0.004)
  for (const side of [-1, 1]) {
    box(side * 0.177, 0.972, -0.134, 0.101, 0.105, 0.089, boot, 0.021)
    box(side * 0.177, 0.997, -0.164, 0.112, 0.046, 0.043, metal, 0.015)
    gear.webbing(side)
    // Feed the shoulder strap into a keeper behind each latch.
    box(side * 0.143, 1.392, -0.182, 0.053, 0.038, 0.021, boot, 0.007)
    box(side * 0.143, 1.397, -0.193, 0.055, 0.007, 0.008, metal, 0.0025)
    box(side * 0.143, 1.386, -0.196, 0.029, 0.006, 0.004, trim, 0.0015)
    box(side * 0.134, 1.327, -0.194, 0.057, 0.131, 0.037, metal, 0.014)
    box(side * 0.135, 1.34, -0.212, 0.036, 0.059, 0.018, rubber, 0.005)
    for (const k of [0, 1, 2, 3])
      box(side * 0.135, 1.321 + 0.011 * k, -0.221, 0.027, 0.003, 0.002, metal, 0.001)
    box(side * 0.15, 1.209, -0.181, 0.044, 0.054, 0.039, metal, 0.008)
    oval(0.15 * side, 1.208, -0.206, 0.018, 0.018, 0.008, rubber)
  }
  box(0, 1.263, -0.205, 0.201, 0.175, 0.096, boot, 0.021)
  box(0, 1.276, -0.251, 0.178, 0.102, 0.027, metal, 0.008)
  box(0, 1.283, -0.266, 0.146, 0.067, 0.008, rubber, 0.003)
  for (let j = 0; j < 5; j++)
    box(-0.057 + j * 0.028, 1.276, -0.272, 0.017, 0.006, 0.005, j < 2 ? 6 : 4, 0.002)
  for (let j = 0; j < 3; j++) box(-0.053 + j * 0.056, 1.19, -0.257, 0.035, 0.02, 0.009, metal, 0.004)
  box(0.005, 1.246, 0.233, 0.384, 0.584, 0.221, boot, 0.055)
  box(0.005, 1.303, 0.326, 0.345, 0.422, 0.113, shell, 0.047)
  // A recessed heat exchanger, protective ribs and service latches.
  box(0.005, 1.306, 0.383, 0.272, 0.258, 0.014, metal, 0.006)
  box(0.005, 1.306, 0.391, 0.25, 0.231, 0.009, rubber, 0.004)
  for (let k = 0; k < 12; k++) {
    const y = 1.205 + k * 0.0182
    box(0.005, y, 0.398, 0.246, 0.0076, 0.012, metal, 0.003)
  }
  for (const u of [-0.104, -0.035, 0.045, 0.114]) box(u, 1.306, 0.403, 0.006, 0.246, 0.013, metal, 0.002)
  box(-0.056, 1.467, 0.383, 0.152, 0.022, 0.005, trim, 0.002)
  box(0.082, 1.467, 0.383, 0.096, 0.022, 0.005, metal, 0.002)
  box(-0.045, 1.139, 0.383, 0.142, 0.046, 0.009, boot, 0.004)
  for (let j = 0; j < 13; j++)
    box(-0.104 + j * 0.0095, 1.14, 0.388, j % 3 === 0 ? 0.006 : 0.002, 0.025, 0.003, shell, 0.001)
  for (const side of [-1, 1]) {
    const bracket = 0.005 + side * 0.146
    for (const y of [1.174, 1.437]) {
      box(bracket, y, 0.384, 0.028, 0.088, 0.024, metal, 0.007)
      box(bracket, y, 0.397, 0.022, 0.043, 0.009, rubber, 0.003)
      for (const dy of [-0.032, 0.032])
        rod([bracket, y + dy, 0.392], [bracket, y + dy, 0.4], 0.0056, shell)
    }
    box(0.005 + side * 0.087, 1.05, 0.344, 0.143, 0.047, 0.013, metal, 0.006)
    box(0.005 + side * 0.087, 1.05, 0.353, 0.114, 0.026, 0.008, trim, 0.002)
    band([side * 0.167, 1.016, 0.253], [side * 0.167, 1.481, 0.253], 0.061, metal)
    for (const y of [1.072, 1.414])
      band([side * 0.167, y, 0.253], [side * 0.167, y + 0.055, 0.253], 0.066, boot)
    for (const y of [1.144, 1.387, 1.397])
      band([side * 0.167, y, 0.253], [side * 0.167, y + 0.006, 0.253], 0.063, metal)
    const hose = (t: number): V => [
      side * (0.118 + 0.149 * Math.sin(t * Math.PI)),
      1.144 - 0.164 * Math.sin(t * 3.7) + 0.015 * Math.sin(t * 8.2),
      -0.179 + t * 0.462,
    ]
    for (let j = 0; j < 24; j++) rod(hose(j / 24), hose((j + 1) / 24), j % 2 ? 0.018 : 0.02, rubber)
    const outlet: V = [side * 0.119, 1.147, -0.229]
    rod(hose(0), outlet, 0.036, metal)
    oval(...outlet, 0.035, 0.034, 0.009, boot)
    box(side * 0.119, 1.146, -0.237, 0.042, 0.012, 0.008, metal, 0.003)
  }
  rod([0.112, 1.48, 0.232], [0.146, 1.873, 0.295], 0.006, rubber)
  // Two offset elbows. The left palm supports the recorder while the other
  // reaches across the top row of buttons.
  for (const side of [-1, 1]) {
    const shoulder: V = [0.212 * side + 0.011, 1.353, -0.021]
    const elbow: V = side === 1 ? [0.323, 1.102, -0.151] : [-0.259, 1.037, -0.139]
    const wrist: V = side === 1 ? [0.124, 1.183, -0.361] : [-0.123, 1.061, -0.362]
    oval(...shoulder, 0.104, 0.109, 0.121, textile)
    pressure(shoulder, elbow, 0.104, 0.077, 1.22, 1, [[0.218, 0.43, 0.097]])
    const onArm = (p: V, q: V, t: number): V => [
      p[0] + (q[0] - p[0]) * t,
      p[1] + (q[1] - p[1]) * t,
      p[2] + (q[2] - p[2]) * t,
    ]
    band(onArm(shoulder, elbow, 0.224), onArm(shoulder, elbow, 0.365), 0.11, trim)
    band(onArm(shoulder, elbow, 0.39), onArm(shoulder, elbow, 0.427), 0.106, metal)
    // Narrow retroreflective bands at the shoulders and a fabric ID tab.
    band(onArm(shoulder, elbow, 0.252), onArm(shoulder, elbow, 0.273), 0.1115, shell)
    band(onArm(shoulder, elbow, 0.34), onArm(shoulder, elbow, 0.355), 0.1115, boot)
    const tag = onArm(shoulder, elbow, 0.544)
    box(tag[0] + side * 0.072, tag[1], tag[2] - 0.052, 0.043, 0.079, 0.074, textile, 0.018)
    for (let i = 0; i < 3; i++)
      box(
        tag[0] + side * 0.094,
        tag[1] - 0.021 + 0.018 * i,
        tag[2] - 0.053,
        0.005,
        0.009,
        0.045,
        i === 0 ? trim : boot,
        0.002,
      )
    oval(...elbow, 0.085, 0.085, 0.085, textile)
    const forearm = vertices.length
    pressure(elbow, wrist, 0.085, 0.068, 1.08, 1, [[0.801, 0.96, 0.065]])
    band(onArm(elbow, wrist, 0.81), onArm(elbow, wrist, 0.956), 0.076, boot)
    band(onArm(elbow, wrist, 0.89), onArm(elbow, wrist, 0.934), 0.079, metal)
    oval(...wrist, 0.051, 0.051, 0.059, boot)
    const hand = side > 0 ? 1.146 : 1.075
    const rim = -0.012 + 0.126 * side
    oval(rim + side * 0.012, hand, -0.391, 0.031, 0.047, 0.036, boot)
    gear.glove(side, hand)
    const thumb: V = [rim - side * 0.039, hand + 0.028, -0.346]
    rod([rim + side * 0.009, hand + 0.006, -0.367], thumb, 0.019, boot)
    oval(...thumb, 0.027, 0.02, 0.017, textile)
    oval(thumb[0] - side * 0.015, thumb[1], -0.345, 0.018, 0.018, 0.016, boot)
    for (let i = forearm + 6; i < vertices.length; i += 7) vertices[i] += 300
  }
  const recorder = vertices.length
  box(-0.012, 1.111, -0.383, 0.252, 0.155, 0.047, boot, 0.018)
  box(-0.012, 1.108, -0.408, 0.219, 0.126, 0.016, metal, 0.005)
  box(-0.012, 1.116, -0.418, 0.146, 0.082, 0.007, rubber, 0.003)
  for (let j = 0; j < 6; j++) box(-0.047 + j * 0.015, 1.113, -0.423, 0.005, 0.048, 0.002, metal, 0.001)
  for (const side of [-1, 1]) {
    box(-0.012 + side * 0.093, 1.111, -0.419, 0.012, 0.085, 0.007, boot, 0.003)
    for (const y of [1.064, 1.155]) oval(-0.012 + side * 0.093, y, -0.419, 0.004, 0.004, 0.003, metal)
  }
  for (let i = recorder + 6; i < vertices.length; i += 7) vertices[i] += 300
  band([0.009, 1.435, -0.031], [0.009, 1.486, -0.031], 0.169, boot)
  band([0.009, 1.478, -0.031], [0.009, 1.512, -0.031], 0.178, metal)
  const head = vertices.length
  // Double shell, pressure rim, smoked visor and rotating side catches.
  oval(0.008, 1.654, -0.033, 0.188, 0.199, 0.194, shell)
  oval(0.008, 1.645, -0.109, 0.178, 0.161, 0.171, rubber)
  oval(0.008, 1.639, -0.145, 0.165, 0.141, 0.155, 5)
  gear.visorSeal()
  band([0.008, 1.505, -0.041], [0.008, 1.524, -0.041], 0.152, boot)
  for (const side of [-1, 1]) {
    box(0.008 + 0.174 * side, 1.633, -0.041, 0.064, 0.151, 0.133, boot, 0.031)
    box(0.008 + 0.191 * side, 1.638, -0.042, 0.055, 0.109, 0.096, metal, 0.025)
    box(0.008 + 0.214 * side, 1.663, -0.041, 0.017, 0.023, 0.083, trim, 0.007)
    rod([0.008 + 0.191 * side, 1.649, -0.072], [0.008 + 0.165 * side, 1.639, -0.154], 0.013, metal)
    box(0.008 + 0.104 * side, 1.786, -0.145, 0.052, 0.041, 0.073, boot, 0.014)
    const lamp = 0.008 + 0.104 * side
    box(lamp, 1.786, -0.183, 0.046, 0.032, 0.011, metal, 0.005)
    box(lamp, 1.786, -0.189, 0.039, 0.024, 0.008, rubber, 0.0035)
    for (const led of [-1, 1]) {
      const ux = lamp + led * 0.009
      rod([ux, 1.786, -0.19], [ux, 1.786, -0.194], 0.0078, metal)
      oval(ux, 1.786, -0.194, 0.0069, 0.0069, 0.002, shell)
    }
    for (const z of [-0.066, -0.016])
      box(0.008 + side * 0.222, 1.663, z, 0.005, 0.007, 0.007, rubber, 0.002)
    const u = 0.008 + 0.175 * side
    for (let j = 0; j < 3; j++) box(u, 1.659 - j * 0.023, -0.111, 0.04, 0.012, 0.018, metal, 0.004)
    // Retractable visor guide, running over the top of the outer shell.
    const guide = (t: number): V => [
      0.008 + side * (0.101 + 0.011 * Math.sin(3 * t)),
      1.654 + 0.17 * Math.sin(t),
      -0.033 - 0.165 * Math.cos(t),
    ]
    for (let j = 0; j < 20; j++) {
      const t = 0.851 + 0.097 * j
      rod(guide(t), guide(t + 0.097), 0.007, j % 5 === 0 ? metal : shell)
    }
  }
  suitOcclusion(vertices, indices, start, firstIndex)
  for (let i = start; i < vertices.length; i += 7) {
    vertices[i + 6] += i >= head ? 200 : 100
    for (const j of [i, i + 3]) {
      const x = vertices[j],
        z = vertices[j + 2]
      vertices[j] = (i === j ? 8.24 : 0) + x * 0.6 + z * 0.8
      vertices[j + 2] = (i === j ? 42.21 : 0) + z * 0.6 - x * 0.8
    }
  }
}
