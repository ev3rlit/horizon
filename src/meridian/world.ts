import { saltCrust, westCrust } from './crust'
import { windHeight } from './windrows'
import { treads, truckYaw } from './tyre'
import { supportAccess, footingScale, foldedWall } from './support'
import { bearingHouse } from './pylon'
import { walker } from './walker'
import { groundGrid, metalFloorAt } from './ground'
import { buildSurveyor } from './surveyor'
import { cabinDeposit, cabinSalt, depositField, depositedHeight, wheelBank } from './deposits'
export type V = [number, number, number]
export const tilt = 0.288
const hub = 68 * 0.495
export const pivotHeight = hub + 1.1
// A shallow shoulder at the bearing and a rolled outer rim. Map both
// skins into the same profile so the thickness is preserved near the lip.
function dishProfile(h: number) {
  if (h <= 68) return h * 0.495
  if (h > 131) return hub + 91.5 + (h - 131) * 1.29
  const u = ((h - 68) / 63) ** (1 / 1.53)
  const v = 1 - u
  return hub + 91.5 * u ** 1.95 * (1 + 0.585 * v + 0.226 * v * v)
}
const sinTilt = Math.sin(tilt),
  cosTilt = Math.cos(tilt),
  tangent = Math.tan(tilt)
// The western foundry used a broad, squat pedestal. Station scale is
// measured at its foot, so access hardware, salt deposits and collision
// scale together while the envelope of the dish remains independent.
export const westHub = 40.14
const westRise = westHub / 68
const westTilt = 0.598
export const westAzimuth = 0.097
const westX = Math.sin(westAzimuth),
  westZ = Math.cos(westAzimuth)
export function receiverTilt(x: number, z: number, k: number) {
  return x === 64 ? tilt : x < 0 && k < 1.5 && z > 300 ? westTilt : 0
}
export const stations: V[] = [
  [64, 94, 1],
  [-312.8, 135.69, 0.85],
  [-422, 572, 1.436],
]
for (let j = 0; j < 24; j++)
  stations.push([-360.32 - 20.17 * j, 819 + 386.7 * j, 1.268], [3950 + 320 * j, 1700 + 405 * j, 1])
for (let j = 0; j < 10; j++)
  stations.push([1710 + 1010 * j, 1300 * j - 2500, 3.1], [-3550 - 1100 * j, 1300 * j - 2500, 3.1])
const sandBanks = stations.filter(([x, z]) => Math.hypot(x, z) < 1800)
// Low, widely spaced instruments break up the horizon beneath the west row.
const relays: V[] = [
  [-1188, 2110, 1.05],
  [-1073, 2220, 1],
  [-51, 2494, 0.62],
  [590, 2690, 0.85],
  [-811, -748, 0.81],
  [1072, 490, 0.68],
]
export const gates: V[] = [
  [-350, -1230, 2.6],
  [-350, -2900, 2.6],
  [-350, -4570, 2.6],
]
export const views = [
  [0, 0, -3, 0.055, 0.234],
  [105.61, 22, 97.86, -0.38, 0.074],
  [-14, 0, 204, 2.93, 0.452],
  [-247, 0, 416, -0.295, 0.257],
  [310, 0, -480, -1.98, 0.361],
  [2, 0, 31, 0.57, 0.21],
  [101, 0, 40, 0, 0.49],
  [-121, 0, -286, -0.84, 0.235],
  [62, 0, -294, -2.82, 0.324],
]
export function floorAt(x: number, z: number, feet = Infinity) {
  const metal = metalFloorAt(x, z, feet)
  if (metal !== undefined) return metal
  const ridge = windHeight(x, z)
  for (const [cx, cz, k] of sandBanks) {
    if (Math.abs(x - cx) <= 39 * k && Math.abs(z - cz) <= 39 * k)
      return Math.max(ridge, depositedHeight(x, z, cx, cz, k))
  }
  return Math.max(ridge, cabinSalt(x, z) - 0.004)
}
export function allowed(x: number, z: number, h: number) {
  const truckX = (x - 3) * Math.cos(truckYaw) + (z - 43) * Math.sin(truckYaw),
    truckZ = (z - 43) * Math.cos(truckYaw) - (x - 3) * Math.sin(truckYaw)
  if (
    (Math.abs(x - 14.82) < 4.08 && Math.abs(z - 43.6) < 2.61) ||
    (Math.abs(truckX) < 3.84 && Math.abs(truckZ) < 1.7)
  )
    return false
  if (Math.hypot(x - 8.24, z - 42.21) < 0.6) return false
  if (h < 5 && x > 71.25 && x < 74.85 && z > 65 && z < 67) return false
  if (h < 20 && [22, 32].some((a) => [87, 99].some((b) => Math.hypot(128 - x - a, z - b) < 0.86)))
    return false
  if (h < 1 && [57, 71].some((a) => Math.abs(z - a) < 0.62 && Math.abs(Math.abs(x - 101) - 1.36) < 0.61))
    return false
  for (const [cx, cz, k] of relays) if (Math.hypot(cx - x, cz - z) < 7 * k + 0.31) return false
  for (const [cx, cz] of gates) {
    const dx = Math.abs(x - cx),
      dz = Math.abs(z - cz)
    if ((dz < 59 && Math.abs(dx - 231) < 32) || (dz < 23.6 && dx < 89)) return false
    if (cz !== gates[2][1] && z < cz && Math.abs(dx - 231) < 6 && Math.abs(((cz - z) % 334) - 167) < 6)
      return false
  }
  return !stations.some(([a, b, k]) => {
    const dx = x - a,
      dz = z - b
    const radius = Math.hypot(dx, dz)
    if (radius > 32 * k + 0.32) return false
    const west = receiverTilt(a, b, k) === westTilt
    const slope = (west ? dx * westX + dz * westZ : dz) / Math.max(0.01, radius)
    const wallScale = a === 64 ? footingScale(Math.atan2(dx, dz)) : 1
    const compression =
      a === 64
        ? (0.3367 * hub) / (pivotHeight - tangent * 20 * slope)
        : west
          ? 68 / 6 / (westHub - 20 * Math.tan(westTilt) * slope)
          : 1 / 6
    return radius < (31.17 * k - compression * h) * wallScale + 0.32
  })
}
export function geometry() {
  const vertices: number[] = [],
    indices: number[] = []
  function quad(a: V, b: V, c: V, d: V, n: V, m: number, n2 = n, n3 = n2, n4 = n) {
    const i = vertices.length / 7
    vertices.push(...a, ...n, m, ...b, ...n2, m, ...c, ...n3, m, ...d, ...n4, m)
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  function reflectGantry(from: number) {
    for (let i = from; i < vertices.length; i += 7) {
      vertices[i] = 128 - vertices[i]
      vertices[i + 3] *= -1
    }
  }
  function box(x: number, y: number, z: number, w: number, h: number, l: number, m = 1) {
    const o = [x, y, z],
      r = [w / 2, h / 2, l / 2]
    for (let i = 0; i < 3; i++)
      for (const sign of [-1, 1]) {
        const n: V = [0, 0, 0]
        n[i] = sign
        function p(u: number, v: number): V {
          return o.map((t, j) => t + r[j] * (j === i ? sign : j === (i + 1) % 3 ? u : v)) as V
        }
        quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), n, m)
      }
  }
  // Rounded sheet-metal folds. Each edge has a common analytic normal and
  // shared tangent across the panels, including the eight corner patches.
  function bentBox(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    l: number,
    m: number,
    round: number,
  ) {
    const r = Math.min(round, w * 0.495, h * 0.495, l * 0.495)
    const center = [x, y, z],
      radii = [w / 2, h / 2, l / 2]
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const start = vertices.length / 7
        for (let i = 0; i < 4; i++)
          for (let j = 0; j < 4; j++) {
            const p = [0, 0, 0]
            p[axis] = radii[axis] * sign
            p[u] = (i < 2 ? -1 : 1) * (radii[u] - (i === 1 || i === 2 ? r : 0))
            p[v] = (j < 2 ? -1 : 1) * (radii[v] - (j === 1 || j === 2 ? r : 0))
            const inner = p.map((a, k) => Math.min(radii[k] - r, Math.max(-radii[k] + r, a)))
            const dir = p.map((a, k) => a - inner[k])
            const len = Math.hypot(...dir)
            const n = dir.map((a) => a / len)
            vertices.push(...inner.map((a, k) => center[k] + a + r * n[k]), ...n, m)
            if (i && j) {
              const q = start + 4 * i + j
              indices.push(q - 5, q - 4, q, q - 5, q, q - 1)
            }
          }
      }
  }
  function lathe(
    x: number,
    y: number,
    z: number,
    profile: number[][],
    m: number,
    count = 24,
    axle = false,
  ) {
    for (let j = 1; j < profile.length; j++) {
      const [a, b] = profile[j - 1],
        [c, d] = profile[j]

      function point(t: number, r: number, h: number): V {
        const u = r * Math.cos(t),
          v = r * Math.sin(t)
        return axle ? [x + u, y + v, z + h] : [x + u, y + h, z + v]
      }
      const normalAt = (index: number) => {
        // Share the tangent across the underside, keeping the rolled lip sharp.
        let dr = c - a,
          dy = d - b
        if (profile.length > 24 && index > 0 && index < profile.length - 7) {
          dr = profile[index + 1][0] - profile[index - 1][0]
          dy = profile[index + 1][1] - profile[index - 1][1]
        }
        const length = Math.hypot(dr, dy)
        return (angle: number): V =>
          point(angle, dy / length, -dr / length).map((v, i) => v - [x, y, z][i]) as V
      }
      const inner = normalAt(j - 1),
        outer = normalAt(j)
      for (let i = 0; i < count; i++) {
        const s = (i * 2 * Math.PI) / count,
          t = ((i + 1) * 2 * Math.PI) / count
        quad(
          point(s, a, b),
          point(t, a, b),
          point(t, c, d),
          point(s, c, d),
          inner(s),
          m,
          inner(t),
          outer(t),
          outer(s),
        )
      }
    }
  }
  function rod(a: V, b: V, r = 0.045, m = 2) {
    const [x, y, z] = b.map((v, i) => v - a[i]),
      l = Math.hypot(x, y, z),
      h = Math.hypot(x, z)
    const u = h ? [z / h, 0, -x / h] : [1, 0, 0],
      v = [(y * u[2]) / l, h / l, (-y * u[0]) / l]
    function norm(j: number) {
      return u.map((f, i) => f * Math.cos((Math.PI * j) / 4) + v[i] * Math.sin((Math.PI * j) / 4)) as V
    }
    function p(o: V, n: V) {
      return o.map((f, i) => f + n[i] * r) as V
    }
    for (let i = 0; i < 8; i++) {
      const n = norm(i),
        k = norm(i + 1)
      quad(p(a, n), p(a, k), p(b, k), p(b, n), n, m, k)
    }
  }
  function capped(a: V, b: V, r: number, m: number, segments = 12) {
    const delta = b.map((v, i) => v - a[i])
    const normal = delta.map((v) => v / Math.hypot(...delta)) as V
    const h = Math.hypot(normal[0], normal[2])
    const [x, y, z] = normal
    const u: V = h ? [z / h, 0, -x / h] : [1, 0, 0]
    const v: V = [y * u[2], h, -y * u[0]]
    const n = (i: number) =>
      u.map(
        (q, k) =>
          q * Math.cos((i * Math.PI * 2) / segments) + v[k] * Math.sin((i * Math.PI * 2) / segments),
      ) as V
    const offset = (p: V, d: V) => p.map((q, i) => q + r * d[i]) as V
    for (let i = 0; i < segments; i++) {
      const m0 = n(i),
        m1 = n(i + 1)
      const a0 = offset(a, m0),
        a1 = offset(a, m1),
        b0 = offset(b, m0),
        b1 = offset(b, m1)
      quad(a0, a1, b1, b0, m0, m, m1)
      quad(b, b0, b1, b, normal, m)
      quad(a, a1, a0, a, [-x, -y, -z], m)
    }
  }
  // Material 0 is a continuous salt plain. Shadow passes skip it.
  quad([-30000, 0, -30000], [30000, 0, -30000], [30000, 0, 30000], [-30000, 0, 30000], [0, 1, 0], 0)
  const tiles = groundGrid(vertices, indices)
  const groundCount = indices.length - 6
  const batches: { x: number; z: number; radius: number; first: number; count: number }[] = []
  // Finish all local deformations in double precision, then pack each group
  // once. Do not keep a second, JS-number copy of the entire station field.
  // Reserves cover about 76 MiB of vertices and 25 MiB of indices.
  // They may grow, and only the populated subarrays reach the GPU.
  let vertexData = new Float32Array(20 * 1024 * 1024)
  let indexData = new Uint32Array(7 * 1024 * 1024)
  let floatCount = 0,
    indexCount = 0
  function flush() {
    const nv = floatCount + vertices.length,
      ni = indexCount + indices.length
    if (nv > vertexData.length) {
      const larger = new Float32Array(Math.max(nv, vertexData.length * 1.5))
      larger.set(vertexData)
      vertexData = larger
    }
    if (ni > indexData.length) {
      const larger = new Uint32Array(Math.max(ni, indexData.length * 1.5))
      larger.set(indexData)
      indexData = larger
    }
    vertexData.set(vertices, floatCount)
    const baseVertex = floatCount / 7
    for (let j = 0; j < indices.length; j++) indexData[indexCount + j] = baseVertex + indices[j]
    floatCount = nv
    indexCount = ni
    vertices.length = indices.length = 0
  }
  flush() // The ground tiles occupy the first span of both buffers.
  function batch(x: number, z: number, radius: number) {
    batches.push({ x, z, radius, first: indexCount, count: indices.length })
    flush()
  }
  function fitSocket(from: number, to = vertices.length, x = 64, z = 94, k = 1) {
    const west = x !== 64
    const destination = west ? k * westHub : pivotHeight
    const origin = west ? k * westHub : hub
    const slope = k * 20 * (west ? Math.tan(westTilt) : tangent)
    for (let i = from; i < to; i += 7) {
      const dz = vertices[i + 2] - z,
        dx = vertices[i] - x
      const r = Math.max(0.01, Math.hypot(dx, dz))
      const height = vertices[i + 1]
      const stretch = (destination - (slope * dz) / r) / origin
      vertices[i + 1] = height * stretch
      // Inverse transpose for the angular change in support height.
      const grad = (slope * height) / (origin * r * r * r)
      const ny = vertices[i + 4] / stretch
      const nx = vertices[i + 3] - ny * grad * dz * dx
      const nz = vertices[i + 5] + ny * grad * dx * dx
      const len = Math.hypot(nx, ny, nz)
      vertices[i + 3] = nx / len
      vertices[i + 4] = ny / len
      vertices[i + 5] = nz / len
    }
  }
  for (const [receiver, [x, z, k]] of stations.entries()) {
    const west = receiverTilt(x, z, k) === westTilt
    const exponent = x === 64 ? 1.53 : west ? 2.136 : 1.59
    const baseStart = vertices.length
    const close = Math.hypot(x, z) < 1600,
      N = x === 64 ? 240 : close ? 160 : 64
    function shell(p: number[][], m = 1) {
      if (x === 64 && p[0][1] < 1 && p[0][0] >= 31) {
        foldedWall(
          p.map(([r, y]) => [r, y * 0.495]),
          m === 1 ? 20 : m,
          quad,
        )
        return
      }
      lathe(
        x,
        0,
        z,
        p.map(([r, h]) =>
          x === 64
            ? [
                h >= 62 && h < 68 && r >= 22
                  ? 21.5 + (r - 22) * 0.215
                  : r > 34
                    ? 34 + (r - 34) * 0.668
                    : r,
                dishProfile(h),
              ]
            : west
              ? [
                  k * (r > 34 ? 34 + (r - 34) * 0.2992 : r),
                  k *
                    (h < 68
                      ? h * westRise
                      : westHub + (Math.min(136, h) - 68) * 0.4812 + Math.max(h - 136, 0) * 0.37),
                ]
              : [r * k, h * k],
        ),
        m === 1 ? receiver + 20 : m,
        N,
      )
    }
    shell([
      [31, -1],
      [31, 1],
      [20, 67],
      [20, 71],
    ])
    shell(
      [
        [31.4, 0],
        [31.4, 1.2],
        [30.9, 1.4],
        [30.9, 2],
      ],
      3,
    )
    shell(
      [
        [x === 64 ? 18 : 21, 62],
        [22, 62],
        [22, 65],
        [24, 65],
        [x === 64 ? 22 : 24, 69],
        [x === 64 ? 22 : west ? 24 : 34, 70],
      ],
      x === 64 ? 1 : 2,
    )
    if (west || (close && x !== 64)) {
      supportAccess(vertices, [x, z, k], west ? westRise : 1, rod, box)
      shell(
        [
          [20, 60],
          [22.83, 60],
          [23, 60.18],
          [23, 61],
          [21, 62],
        ],
        19,
      )
      shell(
        [
          [22.97, 60.24],
          [23.12, 60.29],
          [23.12, 60.47],
          [22.97, 60.54],
        ],
        16,
      )
      if (close) {
        for (let j = 0; j < 120; j++) {
          const a = (j * Math.PI) / 60
          const screw = (r: number, h: number): V => [
            x + r * k * Math.cos(a),
            h * (west ? westRise : 1) * k,
            z + r * k * Math.sin(a),
          ]
          rod(screw(22.48, 59.81), screw(22.48, 60.015), 0.136 * k, 19)
          if (j % 4 === 0) rod(screw(22.18, 59.55), screw(22.18, 60.19), 0.16 * k, 2)
        }
      }
    }
    const dishStart = vertices.length
    const dish = [
      [0, 68],
      [25, 68],
    ]
    const rings = x === 64 ? 40 : 24
    for (let i = 1; i <= rings; i++)
      dish.push([25 + (149 * i) / rings, 68 + 63 * Math.pow(i / rings, exponent)])
    shell([...dish, [174, 134], [171, 134], [153, 123], [120, 108], [80, 96], [26, 91], [0, 91]])
    shell(
      [
        [174.15, 131],
        [174.15, 132.2],
        [174, 132.4],
      ],
      2,
    )
    shell(
      [
        [0, 90],
        [6, 90],
        [2, 158],
        [5, 159],
        [5, 164],
        [0, 164],
      ],
      3,
    )
    if (x === 64) {
      shell([
        [21.36, 67.5],
        [22.67, 66.62],
        [23.95, 67.22],
        [24.1, 68.17],
      ])
      shell(
        [
          [23.98, 67.23],
          [24.18, 67.47],
          [24.18, 67.78],
          [24.12, 67.84],
        ],
        3,
      )
      fitSocket(baseStart, dishStart)
      for (let i = dishStart; i < vertices.length; i += 7) {
        const y = vertices[i + 1] - hub,
          dz = vertices[i + 2] - 94
        vertices[i + 1] = pivotHeight + y * cosTilt - dz * sinTilt
        vertices[i + 2] = 94 + y * sinTilt + dz * cosTilt
        const ny = vertices[i + 4],
          nz = vertices[i + 5]
        vertices[i + 4] = ny * cosTilt - nz * sinTilt
        vertices[i + 5] = ny * sinTilt + nz * cosTilt
      }
    }
    if (west) {
      // The rotating thrust plate meets the vertical bearing at r=20.
      // Keep the entire wide flange in this frame to avoid intersecting
      // the underside on the high side of the pivot.
      shell([
        [0, 66],
        [21, 66],
        [25, 66.5],
        [31, 66],
        [34, 65.1],
        [36, 65.35],
        [36, 66.9],
        [38, 69.63],
      ])
      shell(
        [
          [35.9, 65.5],
          [36.32, 65.5],
          [36.32, 66.1],
          [35.9, 66.2],
        ],
        2,
      )
      for (const t of [0.43, 0.78]) {
        const r = 25 + 149 * t,
          h = 68 + 63 * t ** exponent
        shell(
          [
            [r - 0.45, h - 0.47],
            [r + 0.03, h - 0.18],
            [r + 0.51, h + 0.17],
          ],
          16,
        )
      }
      // Incline the reflector, then turn the whole instrument in azimuth.
      fitSocket(baseStart, dishStart, x, z, k)
      const t = westTilt,
        c = Math.cos(t),
        s = Math.sin(t),
        pivot = westHub * k
      for (let i = dishStart; i < vertices.length; i += 7)
        for (let j = 0; j <= 3; j += 3) {
          const cy = j === 0 ? pivot : 0,
            cz = j === 0 ? z : 0
          const y = vertices[i + j + 1] - cy,
            v = vertices[i + j + 2] - cz
          vertices[i + j + 1] = cy + y * c - v * s
          vertices[i + j + 2] = cz + y * s + v * c
        }
      for (let i = baseStart; i < vertices.length; i += 7)
        for (let j = 0; j <= 3; j += 3) {
          const cx = j ? 0 : x,
            cz = j ? 0 : z
          const dx = vertices[i + j] - cx,
            dz = vertices[i + j + 2] - cz
          vertices[i + j] = cx + westZ * dx + westX * dz
          vertices[i + j + 2] = cz + westZ * dz - westX * dx
        }
    }
    if (close && x !== 64 && !west) {
      shell(
        [
          [21, 65],
          [27, 65],
          [27, 66.2],
          [21, 66.2],
        ],
        7,
      )
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6,
          pt = (r: number, y: number): V => [x + k * r * Math.cos(a), k * y, z + k * r * Math.sin(a)]
        rod(pt(5, 161), pt(164, 129), 0.16 * k, 3)
        for (let j = 0; j < 4; j++)
          rod(pt(31.33 - j * 2.5, 15 * j), pt(28.83 - j * 2.5, 15 * j + 15), 0.13 * k, 19)
      }
    }
    batch(x, z, k * 200)
  }
  for (const [x, z, k] of relays) {
    lathe(
      x,
      0,
      z,
      [
        [7, -1],
        [7, 2],
        [4, 9],
        [4, 11],
      ].map(([r, y]) => [r * k, y * k]),
      3,
      20,
    )
    lathe(
      x,
      0,
      z,
      [
        [4, 10],
        [21, 10],
        [21, 13],
        [19, 17],
        [15, 21],
        [10, 24],
        [3, 26],
        [0, 26],
      ].map(([r, y]) => [r * k, y * k]),
      2,
      32,
    )
    rod([x, 24 * k, z], [x, 33 * k, z], 0.16 * k, 3)
    rod([x + 27 * k, 0, z], [x + 27 * k, 15 * k, z], 0.28 * k, 3)
    batch(x, z, 32 * k)
  }
  // South baseline. The hollow cores line up when seen along their common axis.
  for (const [cx, cz] of gates) {
    const rim = (profile: number[][], m: number) => lathe(cx, 365, cz, profile, m, 224, true)
    rim(
      [
        [322, -18],
        [348, -20],
        [363, -15],
        [369, -10],
        [369, 10],
        [363, 15],
        [348, 20],
        [322, 18],
        [322, -18],
      ],
      15,
    )
    rim(
      [
        [316, -17],
        [324, -17],
        [324, 17],
        [316, 17],
        [316, -17],
      ],
      2,
    )
    rim(
      [
        [308, -12],
        [313, -12],
        [313, 12],
        [308, 12],
        [308, -12],
      ],
      4,
    )
    for (const sign of [-1, 1]) {
      const z = cz + sign * 20
      rim(
        [
          [341, sign * 19],
          [342, sign * 21],
          [344, sign * 21],
          [345, sign * 19],
        ],
        3,
      )
      const x = cx + 231 * sign
      // Skewed concrete foundations are paired with steel bearing housings.
      bentBox(x, 58, cz, 58, 116, 110, 14, 1.4)
      bentBox(x, 4, cz, 63, 8, 115, 14, 0.71)
      bentBox(x, 113, cz, 62.8, 3.2, 112, 3, 0.65)
      bentBox(x, 124, cz, 65, 11, 113, 2, 1.13)
      for (let j = 0; j < 6; j++) {
        const u = x - 25 + 10 * j
        box(u, 56, cz, 1.68, 108, 111, 2)
        box(u, 61, cz, 1.17, 97, 113, 16)
        for (const side of [-1, 1]) {
          const v = cz + 55.5 * side
          box(u, 109, v, 4.68, 7, 3.85, 3)
          box(u, 122, v, 5.93, 10.66, 3.47, 1)
          for (const y of [109, 124]) rod([u, y, v], [u, y, v + 3.22 * side], 1.04, 2)
          box(u, 14, v, 3.29, 9, 3.93, 14)
          if (cz !== gates[0][1]) rod([u, 9, v + 2 * side], [u, 19, v + 2 * side], 0.52, 19)
        }
      }
      for (const side of [-1, 1]) {
        const v = cz + 55.6 * side
        box(x, 81, v, 58, 1.27, 3.77, 2)
        box(x, 82, v, 58, 0.4, 4.68, 3)
        for (let j = 0; j <= 10; j++)
          rod(
            [x - 28 + j * 5.6, 82, v + side * 2.235],
            [x - 28 + j * 5.6, 83.5, v + side * 2.235],
            0.092,
            3,
          )
        rod([x - 28, 83.5, v + side * 2.235], [x + 28, 83.5, v + side * 2.235], 0.117, 4)
        for (let j = 0; j < 5; j++) {
          const u = x - 20 + j * 10
          box(u, 102, v, 6, 6.9, 1.597, 2)
          for (let h = 0; h < 6; h++) box(u, 99.3 + h, v + side * 0.8, 5.86, 0.301, 0.312, 3)
        }
        for (let j = 0; j < 4; j++) {
          const u = x - 21 + j * 14
          box(u, 118, v, 11.75, 5.6, 2.34, 2)
          box(u, 118, v + side * 1.11, 10.74, 3.34, 0.452, 3)
        }
        // Two vertical chases and the recess between each concrete pour.
        const faceX = x + side * 29
        for (let k = 0; k < 6; k++) {
          const q = cz + (k - 2.5) * 18
          box(faceX, 60, q, 1.33, 103, 1.63, 14)
          box(faceX + side * 0.62, 60, q, 0.34, 102, 0.43, 19)
          box(faceX + side * 0.37, 12.3, q, 1.86, 8.6, 2.78, 14)
        }
        for (const height of [47, 82]) {
          box(faceX + side * 0.973, height, cz, 2.05, 0.89, 112.8, 19)
          box(faceX + side * 0.988, height + 0.5, cz, 2.47, 0.224, 113, 3)
        }
      }
      for (let j = 0; j < 72; j++) {
        const angle = (Math.PI * j) / 36
        const p = (r: number, offset: number): V => [
          cx + r * Math.sin(angle),
          365 + r * Math.cos(angle),
          z + offset * sign,
        ]
        rod(p(346, 0), p(365, -7), 1.25, 19)
        rod(p(310, -12), p(322, -12), 1.8, 3)
        if (j % 6 === 0) {
          rod(p(323, -0.4), p(339, 0.51), 0.979, 2)
          for (const h of [324, 328.5, 333]) {
            rod(p(h, 0.56), p(h + 3.61, 0.777), 0.453, 6)
          }
        }
        if (j % 3 === 0) {
          const pt = (r: number, a: number, d: number): V => [
            cx + r * Math.sin(angle + a),
            365 + r * Math.cos(angle + a),
            z + sign * d,
          ]
          for (const side of [-1, 1]) {
            rod(pt(338, 0.007 * side, 1), pt(364, 0.017 * side, -4), 1.23, 19)
            rod(pt(339, 0.0074 * side, 1), pt(342, 0.0086 * side, 0.36), 1.44, 2)
            rod(pt(355, 0.01354 * side, -2.27), pt(359, 0.01508 * side, -3.04), 1.44, 3)
            rod(pt(338, 0.007 * side, 1), pt(333, 0.007 * side, 0), 0.74, 2)
            rod(pt(347, 0.012 * side, 1), pt(347, 0.012 * side, 3.1), 1.08, 2)
            rod(pt(367, 0.015 * side, -5), pt(370, 0.012 * side, -11), 1.14, 2)
          }
          rod(pt(311, -0.024, -7.5), pt(311, 0.024, -7.5), 1.85, 3)
        }
      }
      // The rim runs below grade through a pair of reinforced sand stops.
      // A continuous retaining wall and segmented ledge cover its low point.
      const d = cz + 20.81 * sign
      bentBox(cx, 1.43, d, 175, 3.28, 3.32, 14, 0.166)
      box(cx, 3.098, d, 175.43, 0.238, 3.59, 2)
      box(cx, 3.281, d, 175.41, 0.138, 3.73, 10)
      for (let i = -12; i <= 12; i++) {
        const u = cx + i * 7.01
        box(u, 1.56, d + 1.61 * sign, 1.55, 3.15, 1.31, 14)
        box(u, 2.94, d + 1.64 * sign, 1.69, 0.221, 1.39, 19)
        rod([u, 3.2, d + 1.8 * sign], [u, 4.41, d + 1.8 * sign], 0.077, 3)
        if (i % 3 === 0) {
          box(u, 1.923, d + 2.287 * sign, 0.753, 1.49, 0.293, 19)
          box(u, 2.131, d + 2.464 * sign, 0.532, 0.523, 0.072, 2)
          box(u, 2.203, d + 2.506 * sign, 0.413, 0.091, 0.017, 4)
        }
      }
      for (const y of [3.872, 4.414])
        rod([cx - 84.11, y, d + 1.8 * sign], [cx + 84.11, y, d + 1.8 * sign], 0.063, 3)
      if (cz !== gates[2][1]) {
        box(x, 92, cz - 835, 14, 12, 1670, 2)
        box(x, 98, cz - 835, 16, 2, 1670, 1)
        for (let j = 0; j < 5; j++) {
          const z = cz - 334 * j - 167
          box(x, 43, z, 11, 86, 11, 3)
          for (const side of [-1, 1]) rod([x, 43, z], [x, 86, z + side * 46], 3, 3)
        }
      }
    }
    batch(cx, cz - 475, 1360)
  }
  const [gx, gz] = gates[0]
  for (const sign of [-1, 1]) {
    const x = gx + 231 * sign
    for (const side of [-1, 1]) {
      bearingHouse(x, gz, side, sign, box, rod, (a, b, r, m) => capped(a, b, r, m, 10))
      batch(x, gz + side * 55, 72)
    }
  }
  // Rounded wind deposits. Broken crests and a long leeward slope.
  let seed = 149
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  function drift(x: number, z: number, w: number, l: number, h: number, follow = false) {
    const rings = 4,
      segments = 14
    const start = vertices.length / 7
    for (let j = 0; j <= rings; j++) {
      const r = j / rings
      for (let i = 0; i < segments; i++) {
        const a = (2 * Math.PI * i) / segments,
          u = Math.cos(a),
          v = Math.sin(a)
        const q = r * (1 + 0.08 * Math.sin(a * 5) + 0.16 * rand()),
          slope = 1.67 * h * Math.sin(Math.PI * r)
        const nx = (u * slope) / w + (rand() - 0.5) * 0.38,
          nz = (v * slope) / l + (rand() - 0.5) * 0.38
        const length = Math.hypot(nx, 1, nz)
        vertices.push(
          x + w * (u * q + 0.5 * r),
          -0.045 - 0.12 * r ** 7 + h * (1 - r * r) ** 2 * (1 + r * 0.65 * (rand() - 0.55)),
          z + l * q * v,
          nx / length,
          1 / length,
          nz / length,
          follow ? 98 : 8,
        )
        if (j) {
          const a = start + j * segments + i,
            b = start + j * segments + ((i + 1) % segments)
          indices.push(a, b, b - segments, a, b - segments, a - segments)
        }
      }
    }
  }
  depositField(vertices, indices)
  batch(64, 94, 44)
  for (const [x, z, k] of sandBanks.slice(1)) {
    depositField(vertices, indices, x, z, k)
    batch(x, z, 44 * k)
  }
  for (let i = 0; i < 68; i++) {
    const x = rand() * 74 - 32,
      z = rand() * 43 + 10
    if ((Math.abs(x) < 8 && z > 33) || Math.abs(x - 27) < 2) continue
    const size = (0.15 + rand() ** 3) * Math.min(1, z / 40)
    if (size < 0.209) continue
    const width = 1.2 + rand() * 3.7
    const height = 0.04 + size * (0.045 + rand() * 0.086)
    // Overlapping flutes instead of isolated, identical mounds.
    for (let n = 0; n < 4; n++) {
      const u = x + width * size * (rand() - 0.57)
      const v = z + (0.56 + size) * (rand() - 0.5) + 0.18 * (u - x)
      drift(
        u,
        v,
        width * size * (0.36 + rand() * 0.76),
        size * (0.23 + rand() * 0.33),
        height * (0.67 + 0.43 * rand()),
        true,
      )
    }
  }
  cabinDeposit(vertices, indices)
  // Wind packs the upwind edge of disturbed ground into ribbons.
  wheelBank(vertices, indices)
  saltCrust(vertices, indices)
  batch(5, 32, 53)
  westCrust(vertices, indices)
  batch(-319, 570, 321)
  // Long wind shadows break at the four feet of the nearer vertical ring.
  for (const sign of [-1, 1]) {
    for (let j = 0; j < 112; j++) {
      const extent = 0.31 + rand() ** 2 * 1.08
      drift(
        gx + rand() * 174 - 87,
        gz + sign * (22.36 + rand() * 1.3),
        1.48 + rand() * 4.51,
        0.66 + extent * 1.14,
        0.31 + 0.37 * extent,
      )
    }
    batch(gx, gz + sign * 22.35, 110)
    const x = gx + sign * 231
    for (const side of [-1, 1]) {
      const d = gz + 57.71 * side
      for (let i = 0; i < 64; i++) {
        const u = rand() * 63 - 31.5
        if (Math.abs(sign * u + 9) < 3.7) continue
        const extent = 0.28 + 0.93 * rand() ** 2
        drift(
          x + u,
          d + (rand() - 0.125) * side * 0.893,
          1.38 + rand() * 2.66,
          0.46 + extent * 1.1,
          extent * 0.64,
        )
      }
      for (let i = 0; i < 45; i++) {
        const u = gz + rand() * 111 - 55.5
        const extent = 0.19 + 0.63 * rand()
        drift(x + side * 31.68, u, 0.55 + extent * 1.5, 1.68 + rand() * 1.85, extent * 0.77)
      }
    }
    batch(x, gz, 79)
  }
  const gantryStart = vertices.length
  // Service gantry
  for (const x of [22, 32])
    for (const z of [87, 99]) {
      box(x, 10.7, z, 1, 21.4, 1, 3)
      rod([x, 1, z], [54 - x, 21, z], 0.24)
      bentBox(x, 0.27, z, 1.66, 0.71, 1.66, 14, 0.087)
      box(x, 0.671, z, 1.49, 0.105, 1.49, 19)
      for (const dx of [-0.61, 0.61])
        for (const dz of [-0.61, 0.61])
          capped([x + dx, 0.71, z + dz], [x + dx, 0.84, z + dz], 0.083, 2, 6)
      for (const sign of [-1, 1]) rod([x, 18.66, z], [x, 21.6, z + 1.98 * sign], 0.177, 19)
    }
  // Load bars, cross wires, stringers and the flange under each strip.
  // The gaps pass rays from both the camera and the solar shadow pass.
  for (let j = 0; j < 300; j++)
    box(21.025 + j * 0.05, 21.971, 93, 0.011, 0.058, 16, j % 9 === 0 ? 3 : 19)
  for (let j = 0; j < 160; j++) box(28.5, 21.986, 85.05 + j * 0.1, 15, 0.023, 0.014, 3)
  for (let j = 0; j < 11; j++) {
    const x = 21.015 + j * 1.495
    box(x, 21.44, 93, 0.125, 1, 16.2, 19)
    for (const y of [21.016, 21.88]) box(x, y, 93, 0.313, 0.109, 16.16, 3)
  }
  for (let j = 0; j <= 8; j++) {
    const z = 85 + 2 * j
    box(28.5, 21.7, z, 15, 0.43, 0.102, 2)
    box(28.5, 21.503, z, 15, 0.081, 0.21, 19)
  }
  for (const z of [57, 71]) {
    const top = (z - 45) * 0.55 - 0.195
    for (const x of [25.64, 28.36]) {
      bentBox(x, 0.13, z, 0.72, 0.44, 0.72, 14, 0.042)
      box(x, 0.371, z, 0.559, 0.063, 0.559, 19)
      box(x, top / 2, z, 0.256, top, 0.317, 16)
      for (const side of [-1, 1]) {
        rod([x, top - 3.31, z], [x, top + side * 1.117, z + side * 2.038], 0.111, 19)
        box(x + side * 0.185, 0.44, z, 0.051, 0.118, 0.38, 3)
      }
    }
    box(27, top - 0.15, z, 3.11, 0.43, 0.334, 19)
  }
  for (let i = 0; i < 120; i++) {
    const z = 45 + (i + 0.5) / 3,
      y = ((i + 1) * 22) / 120
    for (let j = 0; j < 50; j++) box(25.53 + j * 0.06, y - 0.029, z, 0.014, 0.058, 0.327, 19)
    box(27, y - 0.021, z - 0.047, 3, 0.034, 0.02, 3)
    box(27, y - 0.023, z + 0.054, 3, 0.037, 0.02, 3)
    box(27, y - 0.036, z + 0.148, 3, 0.073, 0.035, 19)
    box(27, y - 0.056, z - 0.148, 3, 0.094, 0.039, 19)
    box(27, y - 0.014, z - 0.161, 3, 0.029, 0.048, i % 6 === 0 ? 4 : 3)
    for (const x of [25.78, 28.22]) box(x, y - 0.082, z - 0.169, 0.28, 0.08, 0.018, 1)
    if (i % 6 === 0) for (const x of [25.55, 28.45]) rod([x, y, z], [x, y + 1.1, z])
  }
  for (const x of [25.55, 28.45]) {
    for (const y of [0.6, 1.2, -0.2])
      rod([x, y, 45], [x, y + 22, 85], y < 0 ? 0.17 : 0.05, y < 0 ? 2 : 4)
  }
  function rail(x: number, z: number, u: number, v: number) {
    const length = Math.hypot(u, v)
    const dx = u / length,
      dz = v / length
    const bays = Math.ceil(length / 2)
    const side = u ? (z === 101 ? -1 : 1) : x === 21 ? -1 : 1
    const at = (s: number, y: number, r = 0): V => [
      x + dx * s - dz * r * side,
      y,
      z + dz * s + dx * r * side,
    ]
    for (const y of [22.55, 23.1]) capped(at(0, y), at(length, y), 0.047, 4, 20)
    for (let i = 0; i <= bays; i++) {
      const s = (length * i) / bays
      rod(at(s, 22), at(s, 23.099), 0.042, 2)
      capped(at(s, 22.929), at(s, 23.086), 0.054, 3)
      // Two halves pinch the sleeve over an isolating rubber ferrule.
      // The inspection side of the clamp faces the deck.
      for (const y of [22.55, 23.1]) {
        const a = i === 0 ? -0.028 : -0.091,
          b = i === bays ? 0.028 : 0.091
        capped(at(s + a - 0.004, y), at(s + b + 0.004, y), 0.052, 2, 16)
        capped(at(s + a + 0.007, y), at(s + b - 0.007, y), 0.062, 3, 16)
        const front = at(s + (a + b) / 2, y, 0.051)
        const face = b - a - 0.018
        bentBox(...front, dx ? face : 0.031, 0.078, dx ? 0.031 : face, 19, 0.009)
        for (const k of [a + 0.028, b - 0.028]) {
          capped(at(s + k, y, 0.065), at(s + k, y, 0.071), 0.016, 2)
          capped(at(s + k, y, 0.07), at(s + k, y, 0.082), 0.0115, 3, 6)
        }
        if (i < bays && i % 2 === 0) {
          capped(at(s + 0.154, y), at(s + 0.357, y), 0.0483, 1, 20)
          capped(at(s + 0.389, y), at(s + 0.427, y), 0.0482, 1, 20)
        }
      }
    }
  }
  rail(21, 85, 0, 16)
  rail(21, 101, 15, 0)
  rail(21, 85, 4.5, 0)
  rail(28.5, 85, 7.5, 0)
  rail(36, 85, 0, 5.5)
  rail(36, 93.5, 0, 7.5)
  // Drainage joints, raised edges, tread clamps and post sockets. The deck
  // remains a single walkable surface with just a few millimetres of relief.
  for (let j = 0; j <= 8; j++) {
    const z = 85 + 2 * j
    for (const x of [21.085, 35.897]) {
      box(x, 22.034, z, 0.196, 0.061, 0.203, 3)
      for (const side of [-1, 1])
        rod([x, 22.065, z + side * 0.069], [x, 22.082, z + side * 0.069], 0.018, 2)
    }
    box(28.5, 22.008, z, 15, 0.021, 0.035, 3)
  }
  for (let j = 0; j <= 10; j++) box(21.015 + 1.495 * j, 22.006, 93, 0.029, 0.016, 16, 3)
  for (let j = 0; j < 10; j++)
    for (let i = 1; i < 8; i++) {
      const x = 21.015 + 1.495 * j + 0.077,
        z = 85 + i * 2
      box(x, 22.019, z, 0.086, 0.008, 0.116, 19)
      for (const dx of [-0.028, 0.028]) box(x + dx, 22.026, z, 0.013, 0.011, 0.114, 3)
      capped([x, 22.022, z], [x, 22.027, z], 0.021, 2, 12)
      capped([x, 22.027, z], [x, 22.04, z], 0.015, 3, 6)
    }
  for (const side of [21.086, 35.905]) {
    box(side, 22.071, 93, 0.044, 0.143, 15.89, 1)
    for (let i = 0; i < 8; i++) {
      box(side, 22.108, 85.57 + 2 * i, 0.053, 0.048, 0.48, 4)
      box(side, 22.108, 86.16 + 2 * i, 0.053, 0.048, 0.091, 4)
    }
  }
  for (let i = 0; i <= 8; i++) {
    const x = 21 + i * 1.875
    box(x, 22.026, 101, 0.196, 0.052, 0.196, 3)
    rod([x, 22.02, 101], [x, 22.175, 101], 0.083, 3)
    capped([x, 22.146, 101], [x, 22.185, 101], 0.089, 19)
    capped([x, 22.175, 101], [x, 22.208, 101], 0.052, 3)
  }
  box(28.5, 22.076, 100.937, 15, 0.162, 0.053, 1)
  for (let i = 0; i < 2; i++) {
    const x = 25.55 + 2.9 * i
    for (let j = 0; j < 20; j++) {
      const z = 45 + j * 2 + 0.164,
        y = ((j * 6 + 1) * 22) / 120
      box(x, y + 0.017, z, 0.181, 0.057, 0.25, 3)
      rod([x, y, z], [x, y + 0.152, z], 0.066, 3)
      for (const offset of [-0.085, 0.085])
        rod([x, y + 0.031, z + offset], [x, y + 0.05, z + offset], 0.016, 2)
      const point = (t: number, h: number): V => [x, 1.2 + y + t * 0.55 + h, z + t]
      rod(point(-0.162, 0), point(0.033, 0), 0.063, 3)
      if (j % 3 === 0) rod(point(0.04, 0), point(0.406, 0), 0.051, 1)
    }
    rod([x, 1.201, 45], [x, 0.204, 45], 0.052, 4)
    for (let j = 0; j < 3; j++) {
      const m = 12 * j + 6
      rod([x, 0.445 + m * 0.55, 45 + m], [x, 0.445 + m * 0.55, 45 + m + 0.2], 0.067, 3)
      box(x, 0.46 + m * 0.55, 45 + m + 0.19, 0.145, 0.146, 0.132, 2)
      box(x, 0.46 + m * 0.55, 45 + m + 0.113, 0.08, 0.071, 0.032, 6)
    }
  }
  reflectGantry(gantryStart)
  batch(100, 73, 37)
  // Project offsets across the sloping plates as well as up them. The
  // risers turn out at the top so the last step clears the circular race.
  function mountRadius(angle: number, y: number, u: number) {
    const radius = 31.17 - y * 0.3367
    const heading = angle + Math.asin(u / radius)
    return Math.sqrt((radius * footingScale(heading)) ** 2 - u * u)
  }
  // Place folded covers in a tangent frame on the tapered support.
  function enclosure(
    angle: number,
    y: number,
    u: number,
    v: number,
    w: number,
    h: number,
    d: number,
    m: number,
  ) {
    const start = vertices.length
    bentBox(u, y, mountRadius(angle, y, u) + v, w, h, d, m, 0.026)
    const sn = Math.sin(angle),
      cs = Math.cos(angle)
    for (let i = start; i < vertices.length; i += 7) {
      for (let k = 0; k <= 3; k += 3) {
        const x = vertices[i + k],
          z = vertices[i + k + 2]
        vertices[i + k] = (k ? 0 : 64) + cs * x + sn * z
        vertices[i + k + 2] = (k ? 0 : 94) + cs * z - sn * x
      }
    }
  }
  const ladderStart = vertices.length
  const ladders = [-2.146, -1.556, -0.5]
  for (const a of ladders) {
    const pos = (y: number, u: number, v: number): V => {
      const approach = Math.min(1, Math.max(0, (y - 26) / 5.28))
      const r = mountRadius(a, y, u) + v + approach * 1.17
      return [64 + r * Math.sin(a) + u * Math.cos(a), y, 94 + r * Math.cos(a) - u * Math.sin(a)]
    }
    const hand = [0, 26, 31.38]
    for (const side of [-1.069, 1.069]) {
      for (let j = 1; j < hand.length; j++) {
        for (const v of [0.39, 1.31])
          rod(pos(hand[j - 1], side, v), pos(hand[j], side, v), v > 1 ? 0.073 : 0.094, v > 1 ? 3 : 19)
        // The side channels expose an unpainted return along their lips.
        const outer = side + Math.sign(side) * 0.069
        const normal: V = [Math.sin(a), 0, Math.cos(a)]
        quad(
          pos(hand[j - 1], outer, 0.505),
          pos(hand[j - 1], side - Math.sign(side) * 0.076, 0.505),
          pos(hand[j], side - Math.sign(side) * 0.076, 0.505),
          pos(hand[j], outer, 0.505),
          normal,
          1,
        )
        rod(pos(hand[j - 1], outer, 0.503), pos(hand[j], outer, 0.503), 0.031, 3)
      }
      for (let j = 0; j < 30; j++) {
        const h = j * 1.0704
        rod(pos(h, side, -0.123), pos(h, side, 1.318), 0.049, 19)
        capped(pos(h, side, 1.311), pos(h, side, 1.405), 0.052, 3, 6)
      }
      for (let y = 0; y < 31; y += 2.6) {
        const end = Math.min(31.44, y + 2.6)
        rod(pos(y, side, 0.195), pos(end, side, 0.195), 0.094, 1)
        rod(pos(y, side, 1.31), pos(y + 0.23, side, 1.31), 0.07, 4)
        rod(pos(y, side, 0.083), pos(y, side, 0.67), 0.086, 2)
      }
    }
    const lip: V = [Math.sin(a), 0, Math.cos(a)]
    for (let j = 0; j <= 104; j++) {
      const y = (j * 31.34) / 104
      // Folded tread, exposed cut edge and underside reinforcement.
      rod(pos(y - 0.028, -1.085, 0.482), pos(y - 0.028, 1.085, 0.482), 0.031, 19)
      quad(
        pos(y, -1.096, 0.594),
        pos(y, 1.096, 0.594),
        pos(y - 0.073, 1.096, 0.594),
        pos(y - 0.073, -1.096, 0.594),
        lip,
        1,
      )
      quad(
        pos(y, -1.096, 0.19),
        pos(y, 1.096, 0.19),
        pos(y, 1.096, 0.594),
        pos(y, -1.096, 0.594),
        [0, 1, 0],
        3,
      )
      quad(
        pos(y - 0.013, -1.096, 0.19),
        pos(y - 0.013, 1.096, 0.19),
        pos(y - 0.013, 1.096, 0.56),
        pos(y - 0.013, -1.096, 0.56),
        [0, -1, 0],
        19,
      )
      if (j % 6 === 0)
        for (const side of [-1, 1]) {
          const u = 0.923 * side
          rod(pos(y + 0.009, u - 0.127, 0.56), pos(y + 0.009, u + 0.127, 0.56), 0.017, 4)
        }
    }
    for (let j = 0; j < 25; j++) {
      const v = j * 0.04
      const cable = (t: number): V =>
        pos(3.9 + t * 5.9, -1.47 - Math.sin(t * 3.14) * 1.53, 0.26 + Math.sin(t * 3.14) * 0.47)
      rod(cable(v), cable(v + 0.04), 0.063, 2)
      if (j == 0 || j == 24) {
        const y = j === 0 ? 3.9 : 9.8
        enclosure(a, y, -1.47, 0.178, 0.65, 0.891, 0.49, 1)
        enclosure(a, y, -1.47, 0.433, 0.594, 0.774, 0.045, 2)
        enclosure(a, y, -1.47, 0.466, 0.585, 0.763, 0.054, 1)
        const socket = (v: number) => pos(y, -1.47, v)
        capped(socket(0.419), socket(0.541), 0.197, 3)
        capped(socket(0.524), socket(0.644), 0.155, 2, 8)
        capped(socket(0.639), socket(0.68), 0.112, 3, 8)
        for (const u of [-1.681, -1.259])
          for (const v of [-0.31, 0.31])
            capped(pos(y + v, u, 0.474 + v * 0.3367), pos(y + v, u, 0.516 + v * 0.3367), 0.024, 3, 6)
      }
    }
  }
  // Steel landings at the receiver ring.
  for (const a of ladders) {
    const radial = (u: number, r: number, y: number): V => [
      64 + r * Math.sin(a) + u * Math.cos(a),
      y,
      94 + r * Math.cos(a) - u * Math.sin(a),
    ]
    for (const y of [31.46, 32.42, 33.06]) {
      rod(radial(-1.42, 22.42, y), radial(1.42, 22.42, y), 0.066, 4)
      for (const sign of [-1, 1]) {
        rod(radial(sign * 1.42, 20.78, y), radial(sign * 1.42, 22.42, y), 0.071, 3)
        if (y === 31.46)
          rod(radial(sign * 1.42, 22.42, 31.36), radial(sign * 1.42, 22.42, 33.06), 0.071, 3)
      }
    }
    quad(
      radial(-1.46, 20.76, 31.46),
      radial(1.46, 20.76, 31.46),
      radial(1.46, 22.46, 31.46),
      radial(-1.46, 22.46, 31.46),
      [0, -1, 0],
      2,
    )
  }
  // Recessed switch gear, flexible conduit and vertical wall harness.
  for (let j = 0; j < 3; j++) {
    const a = -2.032 + j * 0.04
    const mount = (y: number, standoff: number): V => [
      64 + ((31.17 - y * 0.3367) * footingScale(a) + standoff) * Math.sin(a),
      y,
      94 + ((31.17 - y * 0.3367) * footingScale(a) + standoff) * Math.cos(a),
    ]
    const y = 4.6 + j * 2.06
    enclosure(a, y, 0, 0.196, 0.727, 0.94, 0.659, 1)
    enclosure(a, y, 0, 0.532, 0.679, 0.871, 0.036, 2)
    enclosure(a, y, 0, 0.564, 0.659, 0.854, 0.052, 1)
    enclosure(a, y + 0.167, 0, 0.622, 0.307, 0.117, 0.024, 3)
    enclosure(a, y - 0.149, 0, 0.539, 0.297, 0.14, 0.077, 2)
    for (const side of [-1, 1]) {
      for (const sign of [-1, 1]) {
        const v = sign * 0.353
        const screw = (r: number): V => {
          const p = mount(y + v, r + v * 0.3367)
          return [p[0] + side * 0.264 * Math.cos(a), p[1], p[2] - side * 0.264 * Math.sin(a)]
        }
        capped(screw(0.575), screw(0.618), 0.022, 3, 6)
      }
    }
    for (const side of [-1, 1]) {
      const wire = (v: number): V =>
        mount(y - 2.05 + v * 2.05, 0.58 + 0.81 * Math.sin(v * Math.PI) + side * 0.086)
      for (let k = 0; k < 13; k++) rod(wire(k / 13), wire((k + 1) / 13), 0.035, 2)
    }
    rod(mount(y + 0.4, 0.38), mount(11.1 + j * 1.3, 0.38), 0.087, 1)
    const coupling = (v: number) => mount(y - 2.09, v)
    capped(coupling(-0.102), coupling(0.168), 0.241, 1)
    capped(coupling(0.155), coupling(0.212), 0.213, 2)
    capped(coupling(0.205), coupling(0.266), 0.216, 3)
    capped(coupling(0.253), coupling(0.581), 0.131, 2)
    capped(coupling(0.566), coupling(0.646), 0.183, 3, 8)
    capped(coupling(0.64), coupling(0.751), 0.15, 1)
    capped(coupling(0.743), coupling(0.788), 0.095, 3)
    for (let k = 0; k < 5; k++) {
      const u = y + 0.91 + k * 0.719
      capped(mount(u, 0.38), mount(u + 0.071, 0.38), 0.112, 3)
      rod(mount(u, -0.114), mount(u, 0.392), 0.041, 2)
    }
  }
  fitSocket(ladderStart)
  batch(64, 94, 38)
  function positionCabin(from: number) {
    for (let j = from; j < vertices.length; j += 7) {
      vertices[j] = 14.82 + (vertices[j] - 15) * 1.18
      vertices[j + 1] *= 1.115
      vertices[j + 2] -= 2.4
      const x = vertices[j + 3] / 1.18,
        y = vertices[j + 4] / 1.115,
        z = vertices[j + 5]
      const d = Math.hypot(x, y, z)
      vertices[j + 3] = x / d
      vertices[j + 4] = y / d
      vertices[j + 5] = z / d
    }
  }
  // Dispatch cabin
  const cabinStart = vertices.length
  bentBox(15, 1.7, 46, 6.2, 3.4, 4.3, 1, 0.09)
  bentBox(15, 3.48, 46, 7, 0.17, 5.4, 4, 0.049)
  box(15, 3.358, 46, 6.95, 0.12, 5.35, 1)
  box(14, 3.62, 46, 0.32, 0.19, 0.38, 2)
  lathe(
    14.52,
    3.54,
    46,
    [
      [0.24, 0],
      [0.24, 1.39],
      [0.28, 1.41],
      [0.28, 1.48],
      [0.18, 1.53],
      [0.16, 1.81],
      [0.12, 1.95],
      [0, 1.96],
    ],
    3,
    28,
  )
  for (let i = 0; i < 4; i++) box(14.52, 4.93 + i * 0.096, 46, 0.49, 0.027, 0.49, 2)
  for (let j = 0; j < 3; j++) rod([16.32 + j * 0.78, 3.5, 47], [16.32 + j * 0.78, 4.36, 47], 0.031)
  for (const y of [3.97, 4.36]) rod([16.32, y, 47], [17.88, y, 47], 0.033, 1)
  for (let j = 0; j < 11; j++) box(11.75 + j * 0.65, 3.47, 43.28, 0.034, 0.125, 0.07, 3)
  box(15, 0.12, 46, 6.6, 0.24, 4.6, 3)
  for (let i = 0; i < 3; i++) {
    if (i === 0) box(12.89, 2, 43.77, 1.49, 1.91, 0.18, 2)
    if (i === 0) box(12.89, 2, 43.674, 1.28, 1.73, 0.065, 5)
    box(11.88, 2, 44.65 + i * 1.3, 0.1, 1.52, 1.18, 5)
  }
  box(16.8, 1.38, 43.8, 1.32, 2.7, 0.14, 2)
  bentBox(16.8, 1.38, 43.7, 1.16, 2.58, 0.1, 3, 0.049)
  bentBox(16.8, 2.03, 43.63, 0.82, 0.71, 0.08, 5, 0.036)
  box(15.05, 1.89, 43.808, 0.28, 0.37, 0.12, 2)
  box(16.8, 2.97, 43.69, 0.72, 0.065, 0.15, 6)
  rod([14, 3, 46], [14, 6.45, 46], 0.07)
  box(14, 6.5, 46, 0.153, 0.192, 0.153, 6)
  for (let i = 0; i < 5; i++) box(17, 3.85, 47 + i * 0.16, 1.5, 0.53, 0.09, 3)
  box(17.22, 1.45, 43.6, 0.059, 0.32, 0.083, 2)
  box(17.22, 1.45, 43.549, 0.039, 0.316, 0.038, 3)
  for (const y of [0.52, 1.38, 2.29]) box(16.26, y, 43.631, 0.046, 0.148, 0.076, 4)
  box(16.87, 0.087, 43.38, 1.69, 0.17, 0.59, 10)
  box(16.87, 0.158, 43.07, 1.71, 0.046, 0.044, 4)
  for (let j = 0; j < 3; j++) box(17.79, 1.71 + j * 0.117, 43.836, 0.29, 0.052, 0.049, 3)
  box(12.89, 1.01, 43.62, 1.65, 0.086, 0.37, 1)
  for (let i = 0; i < 3; i++) box(11.804, 1.98, 44 + i * 1.31, 0.091, 1.62, 0.02, 2)
  // Two roof drainage profiles, jack points, exposed fasteners and flashing.
  for (const z of [43.376, 48.624]) {
    box(15, 3.532, z, 6.934, 0.046, 0.123, 3)
    for (let j = 0; j < 24; j++)
      box(11.59 + j * 0.296, 3.493, z + Math.sign(z - 46) * 0.075, 0.025, 0.036, 0.057, 2)
  }
  for (const x of [12.054, 13.77, 15.407, 17.89]) {
    for (let j = 0; j < 7; j++)
      rod([x, 0.342 + j * 0.457, 43.857], [x, 0.342 + j * 0.457, 43.836], 0.012, 3)
    box(x, 0.182, 43.739, 0.132, 0.162, 0.147, 3)
  }
  for (let k = 0; k < 3; k++) {
    const z = 44.65 + k * 1.3
    box(11.862, 2.793, z, 0.178, 0.056, 1.213, 1)
    box(11.82, 1.186, z, 0.219, 0.053, 1.235, 3)
    for (const offset of [-0.57, 0.57]) box(11.83, 1.988, z + offset, 0.041, 1.54, 0.031, 3)
  }
  box(15.061, 1.904, 43.743, 0.243, 0.335, 0.046, 3)
  for (let j = 0; j < 5; j++) box(15.06, 1.895 + 0.024 * j, 43.715, 0.173, 0.011, 0.017, 2)
  box(15.074, 1.827, 43.706, 0.039, 0.019, 0.028, 6)
  // Flashing, glazing beads, lever and lockset. Their relief catches the
  // low sun and keeps the painted hut legible from a few paces away.
  for (const x of [12.216, 13.564]) {
    bentBox(x, 2.0, 43.628, 0.056, 1.83, 0.069, 3, 0.011)
    box(x, 2, 43.594, 0.019, 1.768, 0.008, 2)
    for (let j = 0; j < 5; j++)
      capped([x, 1.227 + j * 0.384, 43.599], [x, 1.227 + j * 0.384, 43.587], 0.01, 2, 6)
  }
  for (const y of [1.127, 2.873]) bentBox(12.89, y, 43.624, 1.367, 0.061, 0.079, 3, 0.012)
  bentBox(12.89, 2.992, 43.64, 1.67, 0.056, 0.273, 1, 0.018)
  // Rear borrowed light. Its inner opening is shared with the ray-box
  // interior so the same six slats are visible through the front glazing.
  bentBox(16.46, 2.115, 48.166, 1.714, 1.432, 0.142, 2, 0.061)
  box(16.46, 2.115, 48.24, 1.566, 1.271, 0.022, 5)
  for (const side of [-1, 1]) {
    box(16.46 + side * 0.796, 2.115, 48.264, 0.044, 1.355, 0.114, 3)
    box(16.46, 2.115 + side * 0.66, 48.257, 1.635, 0.046, 0.113, 3)
  }
  for (let j = 0; j < 6; j++) box(16.46, 1.59 + j * 0.21, 48.273, 1.575, 0.043, 0.096, 3)
  box(16.46, 2.853, 48.287, 1.951, 0.08, 0.381, 1)
  for (const x of [12.093, 13.83, 15.394, 17.866]) {
    box(x, 1.819, 48.159, 0.019, 3.142, 0.023, 19)
    for (let i = 0; i < 6; i++)
      capped([x, 0.4 + 0.514 * i, 48.15], [x, 0.4 + 0.514 * i, 48.185], 0.014, 3, 6)
  }
  for (const x of [16.388, 17.207]) bentBox(x, 2.03, 43.583, 0.045, 0.768, 0.048, 2, 0.015)
  for (const y of [1.674, 2.387]) bentBox(16.8, y, 43.583, 0.861, 0.045, 0.048, 2, 0.015)
  for (const y of [0.52, 1.38, 2.29]) {
    capped([16.244, y - 0.089, 43.563], [16.244, y + 0.089, 43.563], 0.031, 3)
    bentBox(16.306, y, 43.614, 0.177, 0.096, 0.067, 3, 0.014)
    for (const x of [16.302, 16.36]) capped([x, y, 43.584], [x, y, 43.567], 0.012, 2, 6)
  }
  bentBox(17.208, 1.305, 43.614, 0.1, 0.302, 0.037, 2, 0.016)
  capped([17.207, 1.395, 43.615], [17.207, 1.395, 43.488], 0.033, 3)
  capped([17.207, 1.395, 43.488], [17.002, 1.395, 43.488], 0.021, 3)
  bentBox(16.808, 0.319, 43.633, 1.057, 0.32, 0.056, 10, 0.019)
  for (const x of [11.978, 13.848, 15.665, 17.933]) {
    box(x, 1.754, 43.847, 0.007, 2.978, 0.011, 2)
    box(x + 0.014, 1.754, 43.846, 0.013, 2.978, 0.017, 1)
  }
  for (let j = 0; j < 4; j++) {
    const x = 14.055 + j * 0.414
    for (const y of [0.542, 3.128]) capped([x, y, 43.867], [x, y, 43.83], 0.012, 3, 6)
  }
  positionCabin(cabinStart)
  batch(14.82, 43.6, 6.76)
  // Six-wheel survey crawler
  const truckStart = vertices.length
  // Profile extrusions around the curved windscreen and engine cover.
  function coach(points: number[][], z: number, width: number, material: number) {
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i],
        [u, v] = points[(i + 1) % points.length]
      const l = Math.hypot(u - x, v - y)
      const r = z - width * 0.5,
        b = z + width * 0.5
      quad([x, y, r], [u, v, r], [u, v, b], [x, y, b], [(v - y) / l, (x - u) / l, 0], material)
      for (const sign of [-1, 1]) {
        const f = z + sign * width * 0.5
        const origin: V = [points[0][0], points[0][1], f]
        if (i > 0 && i < points.length - 1)
          quad(origin, [x, y, f], [u, v, f], origin, [0, 0, sign], material)
      }
    }
  }
  box(3, 0.81, 43, 6.3, 0.34, 1.93, 2)
  coach(
    [
      [-0.36, 0.92],
      [2.08, 0.92],
      [2.08, 2.82],
      [1.93, 2.97],
      [0.6, 2.97],
      [0.4, 2.89],
      [-0.26, 1.89],
      [-0.39, 1.54],
    ],
    43,
    2.39,
    4,
  )
  // Cab-over utility crawler. The crown of the windscreen changes the sky
  // reflection across the two panes. All measurements are in vehicle space.
  const screen = (u: number, y: number, recess = 0): V => [
    -0.329 + (y - 1.89) * 0.66 + 0.035 * u * u - recess,
    y,
    43 + u,
  ]
  const screenNormal = (u: number): V => {
    const length = Math.hypot(1, 0.66, 0.07 * u)
    return [-1 / length, 0.66 / length, (0.07 * u) / length]
  }
  for (let j = 0; j < 30; j++) {
    const u = (j - 15) * 0.072,
      v = u + 0.072
    const n = screenNormal(u),
      t = screenNormal(v)
    quad(screen(u, 1.932), screen(u, 2.827), screen(v, 2.827), screen(v, 1.932), n, 5, n, t, t)
    for (const y of [1.932, 2.827]) {
      rod(screen(u, y), screen(v, y), 0.027, 2)
      rod(
        screen(u, y + (y < 2 ? 0.026 : -0.026), 0.012),
        screen(v, y + (y < 2 ? 0.026 : -0.026), 0.012),
        0.009,
        3,
      )
    }
  }
  for (const u of [-1.08, 0, 1.08]) {
    rod(screen(u, 1.927), screen(u, 2.838), 0.026, 2)
    rod(screen(u, 1.917, 0.023), screen(u, 2.824, 0.023), 0.009, 3)
  }
  for (const side of [-1, 1]) {
    const m = side * 0.536
    const axis = m + 0.261
    const base = screen(axis, 1.886, 0.027)
    const join = screen(m, 2.01, 0.071)
    const arm = screen(axis - 0.112, 1.929, 0.061)
    capped(screen(axis, 1.886, -0.056), base, 0.033, 2)
    rod(base, arm, 0.016, 3)
    rod(arm, join, 0.012, 2)
    rod(screen(m - 0.432, 2.033, 0.03), screen(m + 0.419, 1.969, 0.03), 0.017, 2)
    rod(screen(m - 0.25, 2.027, 0.056), screen(m + 0.245, 1.988, 0.056), 0.008, 3)
    for (const u of [m - 0.212, m + 0.195])
      rod(screen(u, 2.005, 0.067), screen(u, 2.004, 0.024), 0.01, 2)
    const z = 43 + side * 0.964
    // Recess the sealed beams inside a chamfered socket and rubber seal.
    bentBox(-0.393, 1.218, z, 0.131, 0.403, 0.436, 4, 0.048)
    bentBox(-0.465, 1.215, z, 0.072, 0.342, 0.389, 2, 0.038)
    for (const [r, x, mat] of [
      [0.154, -0.51, 3],
      [0.137, -0.516, 2],
      [0.123, -0.522, 17],
    ]) {
      capped([-0.471, 1.215, z], [x, 1.215, z], r, mat, 28)
    }
    for (const sign of [-1, 1]) {
      for (const u of [-1, 1]) {
        const y = 1.215 + u * 0.13,
          edge = z + sign * 0.15
        capped([-0.488, y, edge], [-0.516, y, edge], 0.012, 3, 6)
      }
    }
    bentBox(-0.391, 1.508, z, 0.098, 0.134, 0.354, 2, 0.03)
    bentBox(-0.437, 1.508, z, 0.033, 0.103, 0.327, 18, 0.012)
    // Receiver for the removable towing pin.
    const hook = 43 + side * 0.698
    bentBox(-0.477, 0.836, hook, 0.141, 0.173, 0.177, 2, 0.025)
    for (const u of [-0.039, 0.039]) {
      rod([-0.524, 0.856, hook + u], [-0.637, 0.762, hook + u], 0.018, 1)
      rod([-0.637, 0.762, hook + u], [-0.608, 0.711, hook + u], 0.018, 1)
    }
    capped([-0.607, 0.704, hook - 0.068], [-0.607, 0.704, hook + 0.068], 0.022, 3)
    bentBox(-0.347, 0.87, 43 + side * 1.17, 0.402, 0.245, 0.219, 2, 0.05)
    for (let k = 0; k < 3; k++) box(-0.551, 0.852 + k * 0.038, 43 + side * 1.177, 0.015, 0.012, 0.14, 3)
    const flank = 43 + side * 1.206
    bentBox(0.019, 1.427, flank, 0.17, 0.076, 0.046, 18, 0.015)
    for (const y of [1.471, 1.768]) {
      bentBox(0.827, y, flank, 0.06, 0.082, 0.039, 3, 0.01)
      rod([0.836, y - 0.051, flank + side * 0.027], [0.836, y + 0.051, flank + side * 0.027], 0.012, 2)
    }
    const stalk = 43 + side * 1.542
    rod([0.18, 2.041, flank], [0.451, 2.233, stalk], 0.021, 2)
    rod([0.451, 2.233, stalk], [0.451, 2.647, stalk], 0.016, 2)
    bentBox(0.447, 2.431, stalk, 0.123, 0.382, 0.221, 2, 0.038)
    bentBox(0.51, 2.431, stalk, 0.011, 0.343, 0.19, 5, 0.004)
    bentBox(0.447, 2.151, stalk, 0.117, 0.115, 0.216, 2, 0.022)
    for (const x of [2.47, 4.64, 6.085])
      bentBox(x, 1.415, 43 + side * 1.297, 0.137, 0.054, 0.042, 18, 0.017)
  }
  // Louvered radiator with a recessed heat exchanger and a perforated guard.
  bentBox(-0.419, 1.351, 43, 0.107, 0.691, 1.422, 3, 0.032)
  bentBox(-0.469, 1.348, 43, 0.031, 0.632, 1.381, 2, 0.015)
  for (let k = 0; k < 30; k++) {
    const z = 42.34 + k * 0.0454
    box(-0.488, 1.348, z, 0.013, 0.609, 0.011, 3)
  }
  for (let k = 0; k < 8; k++) {
    const y = 1.066 + 0.079 * k
    box(-0.506, y, 43, 0.057, 0.028, 1.362, 2)
    bentBox(-0.526, y + 0.009, 43, 0.017, 0.016, 1.359, 3, 0.005)
  }
  bentBox(-0.537, 1.45, 43, 0.033, 0.131, 0.217, 2, 0.012)
  for (const u of [-0.041, 0.041])
    rod([-0.557, 1.415, 43 + u], [-0.557, 1.488, 43 + u + 0.036], 0.013, 4)
  bentBox(-0.251, 0.692, 43, 0.336, 0.163, 1.745, 2, 0.05)
  bentBox(-0.468, 0.873, 43, 0.089, 0.159, 0.625, 2, 0.014)
  for (let k = 0; k < 5; k++) box(-0.517, 0.886, 42.847 + k * 0.051, 0.01, 0.073, 0.021, 3)
  for (const u of [-1, 1])
    capped([-0.515, 0.872, 43 + u * 0.26], [-0.528, 0.872, 43 + u * 0.26], 0.025, 3, 6)
  bentBox(0.371, 2.929, 43, 0.381, 0.087, 2.414, 4, 0.04)
  box(0.218, 2.882, 43, 0.064, 0.036, 2.339, 2)
  for (const u of [-1.021, -0.942, 0, 0.942, 1.021])
    bentBox(0.184, 2.923, 43 + u, 0.058, 0.039, 0.064, 18, 0.017)
  capped([1.35, 2.98, 43.72], [1.35, 3.132, 43.72], 0.096, 2)
  capped([1.35, 3.131, 43.72], [1.35, 3.158, 43.72], 0.115, 3)
  capped([1.35, 3.156, 43.72], [1.35, 3.313, 43.72], 0.092, 6)
  capped([1.35, 3.311, 43.72], [1.35, 3.325, 43.72], 0.082, 18)
  capped([1.588, 2.97, 42.038], [1.588, 3.122, 42.038], 0.039, 2)
  rod([1.588, 3.11, 42.038], [1.732, 3.919, 42.067], 0.007, 2)
  for (const x of [0.87, 4.1, 5.57]) {
    capped([x, 0.617, 41.971], [x, 0.617, 44.029], 0.123, 2)
    bentBox(x, 0.595, 43, 0.369, 0.401, 0.446, 2, 0.095)
    for (const s of [-1, 1]) {
      rod([x - 0.31, 0.842, 43 + s * 0.615], [x, 0.538, 43 + s * 0.635], 0.053, 3)
      bentBox(x, 0.715, 43 + s * 0.701, 1.132, 0.128, 0.127, 2, 0.032)
    }
  }
  for (const side of [-1, 1]) {
    const z = 43 + side * 1.209
    coach(
      [
        [-0.107, 1.93],
        [0.77, 1.93],
        [0.77, 2.81],
        [0.51, 2.81],
      ],
      z,
      0.045,
      5,
    )
    coach(
      [
        [0.864, 1.93],
        [1.58, 1.93],
        [1.58, 2.8],
        [0.864, 2.8],
      ],
      z,
      0.045,
      5,
    )
    box(1.71, 1.92, z, 0.018, 1.69, 0.028, 2)
    box(1.45, 1.81, z, 0.22, 0.047, 0.054, 2)
    box(2.12, 1.89, z, 0.105, 2.11, 0.065, 2)
    box(2.24, 2.03, z, 0.052, 2.02, 0.065, 3)
    for (let k = 0; k < 12; k++) box(1.95, 2.02 + k * 0.061, z, 0.147, 0.029, 0.08, 2)
    for (const x of [0.87, 4.1, 5.57]) {
      const wheel = (u: number): V => [x + 0.696 * Math.cos(u), 0.61 + 0.696 * Math.sin(u), z]
      for (let j = 0; j < 14; j++)
        rod(wheel((j * Math.PI) / 14), wheel(((j + 1) * Math.PI) / 14), 0.059, 3)
    }
  }
  bentBox(-0.3, 0.863, 43, 0.37, 0.23, 2.52, 4, 0.055)
  bentBox(1.28, 3, 43, 1.35, 0.094, 2.31, 4, 0.04)
  for (const z of [41.84, 44.16]) {
    rod([0.55, 2.6, z], [0.55, 2.62, z + (z < 43 ? -0.36 : 0.36)], 0.035)
    for (let j = 0; j < 2; j++) box(1.65, 0.54 + j * 0.24, z, 0.78, 0.07, 0.36, 3)
    bentBox(2.994, 0.72, z, 1.1, 0.448, 0.246, 3, 0.079)
    const side = Math.sign(z - 43)
    for (const x of [2.667, 3.325]) {
      bentBox(x, 0.703, z, 0.049, 0.468, 0.269, 2, 0.017)
      box(x, 0.75, z + side * 0.139, 0.053, 0.066, 0.015, 3)
    }
    capped([2.97, 0.854, z + side * 0.062], [2.97, 0.854, z + side * 0.149], 0.052, 2)
  }
  bentBox(4.3, 1.97, 43, 4, 1.96, 2.53, 4, 0.064)
  box(4.3, 1.42, 43, 4.02, 0.13, 2.55, 1)
  for (const z of [41.717, 44.283]) {
    for (const y of [1.32, 2.82]) box(4.3, y, z, 3.91, 0.056, 0.074, 3)
    for (const x of [2.4, 6.2]) box(x, 2, z, 0.09, 1.97, 0.073, 3)
    for (let j = 0; j < 3; j++) box(3.09 + j * 0.54, 1.992, z, 0.075, 0.51, 0.027, 1)
  }
  for (let i = 0; i < 9; i++) box(2.4 + i * 0.47, 2, 43, 0.016, 1.88, 2.54, 3)
  for (const z of [41.91, 44.09]) {
    rod([2.5, 3.16, z], [6, 3.16, z])
    for (const x of [2.5, 4, 6]) rod([x, 2.92, z], [x, 3.16, z])

    for (const x of [0.87, 4.1, 5.57]) {
      lathe(
        x,
        0.62,
        z,
        [
          [0.31, -0.251],
          [0.37, -0.259],
          [0.42, -0.263],
          [0.51, -0.248],
          [0.548, -0.231],
          [0.581, -0.199],
          [0.601, -0.161],
          [0.601, 0.161],
          [0.581, 0.199],
          [0.548, 0.231],
          [0.51, 0.248],
          [0.42, 0.263],
          [0.37, 0.259],
          [0.31, 0.251],
        ],
        11,
        48,
        true,
      )
      lathe(
        x,
        0.62,
        z,
        [
          [0, -0.248],
          [0.177, -0.248],
          [0.207, -0.262],
          [0.23, -0.236],
          [0.285, -0.237],
          [0.304, -0.27],
          [0.33, -0.27],
          [0.34, -0.245],
          [0.34, 0.245],
          [0.33, 0.27],
          [0.304, 0.27],
          [0.285, 0.237],
          [0.23, 0.236],
          [0.207, 0.262],
          [0.177, 0.248],
          [0, 0.248],
        ],
        1,
        36,
        true,
      )
    }
  }
  for (const z of [41.64, 44.36]) {
    for (const x of [0.87, 4.1, 5.57]) {
      lathe(
        x,
        0.62,
        z,
        [
          [0, -0.03],
          [0.19, -0.03],
          [0.19, 0.03],
          [0, 0.03],
        ],
        3,
        16,
        true,
      )
      lathe(
        x,
        0.62,
        z,
        [
          [0, -0.073],
          [0.08, -0.073],
          [0.095, -0.057],
          [0.095, 0.057],
          [0.08, 0.073],
          [0, 0.073],
        ],
        2,
        24,
        true,
      )
      for (let k = 0; k < 10; k++) {
        const a = (k * Math.PI) / 5,
          nx = Math.cos(a),
          ny = Math.sin(a)
        lathe(
          x + 0.134 * nx,
          0.62 + 0.134 * ny,
          z,
          [
            [0, -0.054],
            [0.019, -0.054],
            [0.019, 0.054],
            [0, 0.054],
          ],
          2,
          6,
          true,
        )
        lathe(
          x + 0.257 * nx,
          0.62 + 0.257 * ny,
          z + (z < 43 ? 0.029 : -0.029),
          [
            [0, -0.007],
            [0.019, -0.007],
            [0.019, 0.007],
            [0, 0.007],
          ],
          2,
          8,
          true,
        )
      }
    }
    const flank = 43 + Math.sign(z - 43) * 1.28
    for (let i = 0; i < 4; i++)
      box(0.46, 1.65 + i * 0.069, 43 + Math.sign(z - 43) * 1.201, 0.54, 0.038, 0.04, 2)
    bentBox(3.246, 2.197, flank, 0.937, 0.954, 0.056, 3, 0.021)
    box(3.246, 2.192, flank, 0.839, 0.857, 0.077, 2)
    for (let i = 0; i < 15; i++) box(3.246, 1.81 + i * 0.054, flank, 0.822, 0.019, 0.102, 3)
    for (let i = 0; i < 3; i++) box(2.993 + i * 0.256, 2.191, flank, 0.015, 0.864, 0.12, 3)
    for (const x of [2.557, 3.971, 5.386, 6.101]) {
      for (const y of [1.61, 2.604]) {
        bentBox(x, y, flank, 0.092, 0.182, 0.091, 3, 0.024)
        box(x, y - 0.011, flank, 0.053, 0.077, 0.103, 2)
      }
    }
    for (const x of [2.495, 3.94, 5.39, 6.16]) {
      for (let j = 0; j < 6; j++) box(x, 1.363 + j * 0.283, flank, 0.024, 0.026, 0.059, 3)
    }
    bentBox(1.429, 1.803, 43 + Math.sign(z - 43) * 1.219, 0.237, 0.081, 0.058, 2, 0.024)
    box(1.43, 1.819, 43 + Math.sign(z - 43) * 1.26, 0.198, 0.023, 0.042, 3)
    for (const x of [1.63, 4.846, 6.18]) {
      const edge = 43 + Math.sign(z - 43) * 1.126
      box(x, 0.564, edge, 0.07, 0.603, 0.46, 2)
      box(x, 0.294, edge, 0.092, 0.05, 0.462, 3)
    }
  }
  for (const side of [-1, 1]) {
    for (let j = 0; j < 7; j++) {
      const y = 1.82 + 0.118 * j
      box(5.77, y, 43 + side * 1.278, 0.462, 0.047, 0.039, 3)
    }
    box(6.294, 0.895, 43 + side * 1.13, 0.134, 0.219, 0.236, 1)
    box(2.04, 2.26, 43 + side * 1.09, 0.156, 1.68, 0.106, 2)
    rod([2.08, 3.07, 43 + side * 0.95], [3.04, 3.32, 43 + side * 0.95], 0.026, 3)
    bentBox(3, 0.66, 43 + side * 0.87, 1.06, 0.49, 0.43, 3, 0.09)
    for (const x of [2.66, 3.34]) box(x, 0.67, 43 + side * 0.87, 0.056, 0.52, 0.48, 2)
    for (const x of [0.87, 4.1, 5.57]) treads(x, side, quad)
  }
  // Hinged split rear hatch, external locks, rain lip and roof pipe rack.
  for (const side of [-1, 1]) {
    const z = 43 + side * 0.591
    bentBox(6.309, 2.038, z, 0.083, 1.692, 1.141, 4, 0.033)
    for (const y of [1.42, 2.65]) {
      box(6.366, y, z + side * 0.516, 0.076, 0.103, 0.189, 3)
      box(6.352, y, z - side * 0.277, 0.076, 0.089, 0.115, 2)
    }
    rod([6.391, 1.259, z - side * 0.277], [6.391, 2.878, z - side * 0.277], 0.027, 3)
    rod([6.391, 1.827, z - side * 0.277], [6.391, 1.827, z - side * 0.064], 0.026, 3)
    for (let j = 0; j < 3; j++) {
      const u = 43 + side * (0.42 + j * 0.149)
      rod([2.77, 3.046, u], [5.242 + j * 0.152, 3.046, u], 0.066, 3)
      rod([2.799, 3.046, u], [2.87, 3.046, u], 0.072, 2)
      rod([5.129, 3.046, u], [5.19, 3.046, u], 0.072, 2)
    }
    for (let j = 0; j < 3; j++) box(5.301 + j * 0.312, 1.43, 43 + side * 1.287, 0.227, 0.033, 0.042, 4)
    const windowZ = 43 + side * 1.23
    rod([0.469, 2.849, windowZ], [1.65, 2.849, windowZ], 0.028, 3)
    rod([-0.108, 1.915, windowZ], [1.615, 1.915, windowZ], 0.023, 2)
    rod([0.482, 2.824, windowZ], [-0.115, 1.93, windowZ], 0.024, 2)
    rod([0.188, 2.384, windowZ], [0.459, 2.698, 43 + side * 1.526], 0.015, 2)
  }
  for (let i = truckStart; i < vertices.length; i += 7) {
    // Load bulge and contact patch, including the tread blocks.
    if (vertices[i + 1] < 0.261 && (vertices[i + 6] === 11 || vertices[i + 6] === 2)) {
      const f = Math.min(1, Math.max(0, 1 - vertices[i + 1] / 0.261))
      vertices[i + 1] = Math.max(-0.012, vertices[i + 1] - 0.056 * f)
      vertices[i + 2] += (vertices[i + 2] - 43 - Math.sign(vertices[i + 2] - 43) * 1.09) * 0.152 * f
    }
    for (const j of [i, i + 3]) {
      const x = vertices[j] - (j === i ? 3 : 0),
        z = vertices[j + 2] - (j === i ? 43 : 0)
      vertices[j] = (j === i ? 3 : 0) + x * Math.cos(truckYaw) - z * Math.sin(truckYaw)
      vertices[j + 2] = (j === i ? 43 : 0) + z * Math.cos(truckYaw) + x * Math.sin(truckYaw)
    }
  }
  batch(3, 43, 4.88)
  // Inspection gallery with a rotating slotted bearing
  for (let j = 0; j < 96; j++) {
    const a = (j * Math.PI) / 48
    const polar = (r: number, y: number, b = a): V => [
      64 + r * Math.cos(b),
      y * 0.495,
      94 + r * Math.sin(b),
    ]
    rod(polar(21.43, 65.8), polar(22.02, 67.54), 0.17, 9)
  }
  const pipeStart = vertices.length
  for (let j = 0; j < 4; j++) {
    const x = 72 + j * 0.59
    rod([x, 0, 66], [x - 4, 29, 74], 0.18, 3)
    rod([x - 4, 29, 74], [x - 8, 33, 79], 0.18, 3)
    for (let i = 1; i < 11; i++)
      rod(
        [x - i * 0.4, i * 2.9, 66 + i * 0.8],
        [x - i * 0.4 + 0.05, i * 2.9 + 0.21, 66 + i * 0.8 + 0.04],
        0.25,
        2,
      )
  }
  fitSocket(pipeStart)
  const bridgeStart = vertices.length
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 22; j++) {
      const cable = (u: number): V => [35.6 + u * 9, 22.1 - 4 * (5 + i) * u * (1 - u), 86 + i * 0.42]
      rod(cable(j / 22), cable((j + 1) / 22), 0.093)
    }
  }
  for (let i = 0; i < 8; i++) {
    box(36.39 + i * 0.8, 21.1, 92, 0.74, 1, 3.1, 2)
    box(36.39 + i * 0.8, 21.75, 92, 0.79, 0.45, 3, 10)
  }
  for (const z of [90.5, 93.5]) {
    for (const y of [22.55, 23.14]) rod([36, y, z], [42.36, y, z], 0.062, 4)
    for (let i = 0; i < 4; i++) rod([36 + i * 2, 22, z], [36 + i * 2, 23.14, z])
  }
  reflectGantry(bridgeStart)
  for (let i = 0; i < 5; i++) {
    box(71.85 + i * 0.6, 2.36, 66, 0.59, 4.62, 1.23, 3)
    box(71.85 + i * 0.6, 4.72, 66, 0.6, 0.1, 1.38, 4)
    for (let j = 0; j < 10; j++) box(71.85 + i * 0.6, 2.95 + j * 0.13, 65.345, 0.41, 0.06, 0.08, 2)
  }
  const cabinPiping = vertices.length
  for (let i = 0; i < 5; i++) {
    const x = 18.08 + i * 0.057
    rod([x, 0.2, 44], [x, 3.41, 44], 0.021, 2)
  }
  for (const x of [11.92, 17.99]) box(x, 1.67, 43.734, 0.06, 3.34, 0.064, 3)
  for (const x of [11.91, 18.09]) for (const z of [43.84, 48.16]) box(x, 1.7, z, 0.13, 3.4, 0.13, 2)
  for (let i = 0; i < 7; i++) box(17.08, 3.42, 44.8 + i * 0.45, 0.49, 0.17, 0.17, 2)
  rod([14, 5.1, 46], [15.3, 3.55, 46], 0.026, 3)
  for (let i = 0; i < 4; i++) rod([13.6, 5.8 + i * 0.13, 46], [14.44, 5.8 + i * 0.13, 46], 0.015, 3)
  positionCabin(cabinPiping)
  batch(51, 76, 61)
  buildSurveyor(vertices, indices, rod, bentBox)
  batch(8.24, 42.21, 1.45)
  walker(bentBox, rod)
  batch(0, 0, 1.65)
  return {
    batches,
    walkerBatch: batches.at(-1)!,
    tiles,
    groundCount,
    vertices: vertexData.subarray(0, floatCount),
    indices: indexData.subarray(0, indexCount),
  }
}
