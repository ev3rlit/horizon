import type { Boulder } from './rocks.js'
import { hash, noise } from './field-noise.js'
import { mix, smooth } from './time.js'
import type { World } from './world.js'

// Metres, +Z landward. A hooked storm berm is reworked by smaller waves.
// Keep a single, continuous bathymetry across the moving waterline.
export function strandLine(x: number) {
  return -0.23 * x - 0.006 * x * x + 1.1 * Math.sin(x * 0.24) + 0.33 * Math.sin(x * 0.61)
}

export function headland(world: World, side: number, z: number) {
  const {
    seed,
    terrain: { frequency, valley },
  } = world
  const u = z / frequency,
    key = seed + side * 47
  const rift =
    0.66 + 0.6 * noise(u * 1.68, 2, key) + 0.28 * noise(u * 4.8, 9, key) + 0.095 * noise(u * 16, 2, key)
  const channel = 0.17 * Math.sin(2.4 * u + 1.5) * side
  // Opposing promontories, offset in plan so the entrance doesn't read as a funnel.
  const cape = side < 0 ? 650 : 413
  const recede = smooth(cape - 80, cape + 260, -z)
  const spur =
    side < 0 ? 0.32 * Math.exp(-(((z + 91) / 85) ** 2)) : 0.34 * Math.exp(-(((z + 168) / 52) ** 2))
  return valley * (rift + channel + recede * 3.5 - spur - 0.21 * smooth(-50, 125, z))
}

export function coastHeight(world: World, x: number, z: number, spacing: number) {
  const {
    seed,
    terrain: { frequency, relief },
  } = world
  if (z < -1870) return -84
  const side = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const end = side < 0 ? 650 : 413
  const toe = headland(world, side, z)
  const back =
    z - 258 + 62 * Math.sin(x * 0.028) + 139 * (noise(x * 0.007, z * 0.008, seed + 212) - 0.55)
  // A tilted basalt sill links the nearest banks back into the eastern
  // cliffs. It has an exposed, eroded face and a more gently falling back,
  // so the promontory reads as rock from the seaward side as well.
  const wedge = x + 0.56 * z - 39
  const bench = Math.min(wedge, (z + 116) * 0.82 + (x - 118) * 0.36, -z * 0.84 + 16)
  const inland = Math.max(back, ax - toe)
  const scarp =
    inland +
    11 * (noise(0.09 * x, 0.059 * z, seed + 338) - 0.5) * (1 - smooth(2, 8, spacing)) +
    3.6 * (noise(0.22 * x, 0.23 * z, seed + 196) - 0.5) * (1 - smooth(1, 5, spacing))
  const distance = z - strandLine(x)
  const beach =
    distance >= 0
      ? 0.126 * distance + 0.4 * smooth(3, 12, distance) - 0.32 * smooth(11, 18, distance)
      : -0.091 * Math.min(48, -distance) +
        0.54 * Math.sin(distance * 0.21) * smooth(2, 18, -distance) -
        0.054 * Math.max(0, -distance - 48)
  const floor = mix(beach, 0.09 * z - 5.2, smooth(45, 135, ax))
  const grain =
    (noise(0.082 * x, 0.095 * z, seed + 1) - 0.5) * 0.34 +
    (noise(0.345 * x, 0.34 * z, seed + 3) - 0.5) * 0.092 +
    (noise(2 * x, 1.9 * z, seed + 4) - 0.5) * 0.036 * (1 - smooth(0.1, 0.6, spacing))
  const seaBed =
    Math.max(-62, floor) +
    grain +
    (noise(x * 0.024, z * 0.025, seed + 19) - 0.54) * Math.min(3.4, 0.05 * Math.abs(distance))
  const hummocks =
    (noise(x * 0.019, z * 0.016, seed + 451) - 0.47) * 14 +
    (noise(x * 0.089, z * 0.075, seed + 266) - 0.54) * 2.7
  const lip =
    z - 24 - 0.17 * x + 2.89 * Math.sin(0.13 * x) + 4 * (noise(x * 0.096, z * 0.07, seed + 112) - 0.5)
  const ridgeLine =
    (1 - smooth(0.7, 6.6, Math.abs(lip))) * (0.42 + 1.67 * noise(0.054 * x, 0.094 * z, seed + 243))
  const platform =
    mix(seaBed, Math.max(0.07 * z, 0) + 0.6, smooth(-36, -2, scarp)) +
    smooth(14, 97, z) * hummocks +
    smooth(15, 20, z) * ridgeLine
  const scree =
    smooth(-24, 14, scarp) * (4.5 + 8 * noise(0.041 * x, 0.085 * z, seed)) +
    smooth(-42, 14, scarp) * (noise(0.25 * x, 0.25 * z, seed) * 1.5)
  const core = smooth(-19, 17, bench + 11 * (noise(x * 0.075, z * 0.053, seed + 993) - 0.5))
  const rise = 0.36 + 0.43 * smooth(30, 93, x) + 0.21 * smooth(-13, 59, -z)
  const bed =
    core *
    rise *
    smooth(-4, -47, z) *
    (14 +
      29 * noise(x * 0.027, z * 0.042, seed + 914) +
      7.2 * noise(x * 0.11, z * 0.12, seed + 77) +
      5 * noise(x * 0.28, z * 0.29, seed + 242))
  const shelf = platform + bed
  if (scarp < -45) return shelf
  const v = z / frequency,
    u = x / frequency
  const mass =
    0.33 + 0.46 * noise(0.97 * u, 1.68 * v, seed + 5) + 0.32 * noise(2.57 * u, 3.8 * v, seed + 40)
  let ragged = 0
  let a = x * 0.025,
    b = z * 0.024
  for (let i = 0; i < 6; i++) {
    const crack = Math.abs(noise(a, b, seed + 151 * i) - 0.5)
    ragged += (crack - 0.225) * 0.31 * 0.56 ** i * (1 - smooth(7, 27, spacing * 2 ** i))
    const next = a * 1.89 - b * 0.94
    b = b * 1.89 + a * 0.94
    a = next
  }
  const ledges =
    0.32 * smooth(-3, 26, scarp) +
    0.21 * smooth(19, 54, scarp) +
    0.19 * smooth(45, 95, scarp) +
    0.28 * smooth(77, 211, scarp)
  const wearing = smooth(252, 780, Math.hypot(x, z)) * 0.33
  const ridge = relief * (ledges * mass + ragged * smooth(0, 33, scarp)) * (1 - wearing)
  const drop = 1 - smooth(end - 55, end + 58 + ax * 0.66, -z)
  const coast = platform + Math.max(bed, scree + ridge * (1 - 0.48 * smooth(185, 309, z)))
  return mix(-84, coast, drop * (1 - smooth(1160, 1790, -z)))
}

// The same occupied boxes go to the native renderer and the ground-follow
// camera. Keep this scatter independent of camera resolution and paging.
export function coastDeposits(world: World, bed: (x: number, z: number) => number) {
  const rocks: Boulder[] = []
  const { seed } = world
  if (world.render.coast?.outcrops === false) return rocks
  function add(
    id: string,
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw: number,
    tilt: number,
    embed = 0.27,
  ) {
    const y = bed(x, z) + h * (0.5 - embed)
    rocks.push({ id, center: [x, y, z], scale: [w, h, d], yaw, tilt })
  }
  // Outcrops align to the fault at the foot of each flank. Alternating
  // shelves and detached blocks expose different faces of a shared scan.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 56; i++) {
      const r = (k: number) => hash(i, k, seed + side * 13)
      const z = 189 - i * (side < 0 ? 15 : 10.5) + 9 * r(2)
      const x = side * (headland(world, side, z) + 5 + 14 * r(0))
      const s = 26 + 39 * r(1)
      const large = i % 4 !== 0
      add(
        large ? 'ledge' : 'crag',
        x,
        z,
        s,
        s * (0.46 + 0.49 * r(3)),
        s * (0.5 + 0.26 * r(2)),
        -side * (1.15 + r(4) * 0.91 - 0.45),
        (r(5) - 0.6) * 0.53,
        0.6,
      )
      if (i % 2 === 0)
        add('basalt', x - 18 * side, z - 2, s * 0.63, s * 0.42, s * 0.71, r(6) * 6.28, 0.32 * r(7), 0.44)
    }
  }
  for (const [x, z, w, h, d, a] of [
    [-37, -24, 17, 12, 19, 1],
    [-30, -24, 13, 7, 11, 0.6],
    [-41, -19, 22, 9, 12, 1.2],
    [38, -25, 19, 12, 13, 2.4],
    [28, -22, 17, 6, 12, 1.9],
    [48, -36, 28, 20, 26, 0.2],
    [-19, -11, 8, 3, 5, 1.37],
    [17, -16, 6.8, 3, 4.7, 0.7],
    [-13, -17, 5.1, 2.8, 5, 2],
    [-24, 6, 8, 6, 5.5, 2.4],
    [18, 3, 6.1, 3.5, 5.4, 0.4],
    [23, 6, 9, 3.7, 4, 2.3],
    [-7.1, 2.1, 3.6, 1.65, 2.8, 1.9],
    [-8.5, 3.1, 3, 1.2, 2.4, 1.4],
    [10.2, 5.8, 2.8, 1.52, 2.55, 0.72],
    [8.6, 5, 1.95, 0.76, 1.21, 0.5],
    [6.1, 9.6, 0.92, 0.44, 0.8, 1.7],
    [-0.5, 8.5, 1.25, 0.69, 0.83, 0.52],
    [6, -3.3, 2.7, 1.34, 2.3, 2.21],
    [4.2, -3, 1.43, 0.76, 1.3, 1],
    [2.8, -4.1, 1.29, 0.47, 1.13, 0.6],
    [-3.7, -0.65, 1.64, 0.93, 1.39, 1.9],
    [1.6, 4.1, 0.86, 0.34, 0.56, 0.22],
  ])
    add(w > 2.2 ? 'basalt' : 'cinder', x, z, w, h, d, a, 0.09, 0.34)
  // Abraded blocks accumulate below jointed shelves; avoid standing an
  // open-backed scan in the middle of the channel.
  for (const [x, z, radius, count] of [
    [-27, -21, 12, 28],
    [28, -23, 14, 37],
    [46, -37, 18, 31],
    [-16, -12, 10, 17],
    [52, -42, 16, 26],
    [61, -58, 20, 28],
    [83, -71, 21, 21],
    [99, -98, 24, 19],
    [114, -77, 18, 17],
    [10.9, 3.8, 4.7, 22],
    [-8.6, 1.1, 3.55, 17],
    [6, -4, 6, 12],
    [-33, -121, 12, 18],
    [70, -275, 18, 15],
  ]) {
    for (let i = 0; i < count; i++) {
      const r = (k: number) => hash(i, k, seed + ((x * 143) | 0))
      const t = r(1) * Math.PI * 2,
        rad = radius * Math.sqrt(r(0))
      const X = x + rad * Math.cos(t),
        Z = z + rad * Math.sin(t) * 0.74
      const w = radius * (0.066 + 0.52 * r(2) ** 2)
      if (bed(X, Z) + w * 0.66 < -0.45) continue
      add(
        w > 0.85 ? 'basalt' : 'shard',
        X,
        Z,
        w,
        w * (0.47 + 0.43 * r(3)),
        w * (0.5 + 0.66 * r(4)),
        r(5) * 6.28,
        (r(6) - 0.5) * 0.55,
        0.34,
      )
    }
  }
  // Bands of fallen lava above the storm beach break up the floor
  // towards the head of the inlet. Seed them from the transverse joints.
  for (let j = 0; j < 62; j++) {
    const random = (k: number) => hash(j, seed + 773, k * 517)
    const x = (random(1) - 0.5) * 169,
      z = 40 + 216 * random(2)
    const span = 3 + 22 * random(3) ** 2
    for (let i = 0; i < 10; i++) {
      const r = (k: number) => hash(i, j, seed + k * 61)
      const w = span * (i === 0 ? 1 : 0.06 + 0.56 * r(0) ** 3)
      const offset = span * Math.sqrt(i) * r(1)
      const angle = r(2) * Math.PI * 2
      add(
        'basalt',
        x + Math.cos(angle) * offset,
        z + Math.sin(angle) * offset * 0.53,
        w,
        w * (0.3 + 0.65 * r(3)),
        w * (0.62 + 0.36 * r(4)),
        r(5) * 6.28,
        0.3 * r(6),
        0.36,
      )
    }
  }
  // The winter storm berm extends inland in shards of broken basalt.
  // A second offset line is a record of an older landward run-up.
  for (let i = 0; i < 152; i++) {
    const r = (k: number) => hash(i, k, seed + 4209)
    const x = 134 * r(0) - 74
    const front = i % 3 !== 0
    const z = (front ? 24 : 48) + 0.17 * x - 2.89 * Math.sin(0.13 * x) + (r(2) - 0.5) * 9
    const band = noise(x * 0.067, z * 0.099, seed + 243)
    const size = (0.56 + 2.2 * r(1) ** 3.3) * (band + 0.37) * (front ? 1 : 1.68)
    for (let j = 0; j < 6; j++) {
      const h = (k: number) => hash(i, j, seed + 488 * k)
      const X = x + (h(2) - 0.5) * size * 5,
        Z = z + (h(3) - 0.5) * size * 3.6
      const w = j === 0 ? size : size * (0.13 + 0.52 * h(0) ** 2.1)
      if (w < 0.26 || Z < 15 || bed(X, Z) > 28) continue
      add(
        w > 1.33 ? 'basalt' : j % 2 ? 'shard' : 'cinder',
        X,
        Z,
        w,
        w * (0.32 + 0.58 * h(4)),
        w * (0.61 + 0.35 * h(5)),
        h(6) * 6.28,
        (h(7) - 0.5) * 0.8,
        0.31,
      )
    }
  }
  // Storm ridges trap lenses of larger material. Small fragments are
  // carried further than boulders and form a broken high-water strand.
  for (let i = 0; i < 102; i++) {
    const r = (k: number) => hash(i, k, seed + 961)
    const x = (r(1) - 0.5) * 134,
      z = strandLine(x) + r(2) * 54 - 15
    const size = (0.65 + 3.3 * r(0) ** 2) * (0.27 + 0.87 * smooth(7, 41, Math.abs(x)))
    for (let n = 0; n < 5 + Math.floor(11 * r(4)); n++) {
      const q = (k: number) => hash(n, k, seed + 91 * i)
      const angle = 6.283 * q(1)
      const length = Math.sqrt(n) * size * (0.37 + q(2) * 1.4)
      const X = x + Math.cos(angle) * length,
        Z = z + Math.sin(angle) * length * 0.7
      const w = n === 0 ? size : size * (0.095 + 0.54 * q(0) ** 2)
      if (w < 0.16 || (Math.abs(X) < 8 && Z < 14 && Z > -5 && w > 0.52)) continue
      add(
        w > 1.1 ? 'basalt' : q(3) < 0.45 ? 'shard' : 'cinder',
        X,
        Z,
        w,
        w * (0.31 + 0.49 * q(7)),
        w * (0.58 + 0.42 * q(6)),
        q(5) * 6.28,
        (q(4) - 0.47) * 0.56,
        0.33,
      )
    }
  }
  for (let i = 0; i < 970; i++) {
    const r = (k: number) => hash(i, k, seed + 8731)
    const x = 42 * r(0) - 20,
      z = strandLine(x) + (r(1) - 0.29) * 33
    const w = 0.1 + 0.51 * r(2) ** 3.4
    if (noise(x * 0.24, z * 0.47, seed + 113) < 0.22 || bed(x, z) < -0.4) continue
    add(
      i % 3 === 0 ? 'shard' : i % 3 === 1 ? 'cinder' : 'basalt',
      x,
      z,
      w,
      w * (0.28 + r(3) * 0.37),
      w * (0.45 + r(4) * 0.45),
      r(5) * 6.28,
      (r(6) - 0.5) * 0.63,
      0.28,
    )
  }
  return rocks
}
