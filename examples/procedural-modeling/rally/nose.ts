import { floorHeight, undertrays } from './dimensions'
import { sheetMesh } from '../../../packages/rendering/src/host'
import { type Car, type V, pi, mix, mm, Z } from './parts'
import { hood } from './fender'
const curve = (fn: (t: number) => V, n = 48) => Array.from({ length: n + 1 }, (_, i) => fn(i / n))
function fade(x: number) {
  const w = Math.min(1, Math.max(0, x))
  return w * w * w * (10 + w * (-15 + 6 * w))
}
function fogPocket(x: number, y: number) {
  // The upper die rolls into the headlamp seat above the grille bar. Keep the
  // lower lip narrow where the pressing meets the valance.
  const r = Math.hypot(Math.abs(x) - 425, y - 406)
  const shoulder = fade((y - 396) / 75)
  return 65 * fade(1 - (r - 76) / (32 + 42 * shoulder))
}
function noseSection(s: number, y: number) {
  const r = (y - 390) / 305
  const sweep = 20 * s ** 2 + 52 * s ** 4 + 63 * Math.abs(s) ** 9
  const roll = 1 - 0.55 * s ** 4
  const depth = 1980 - sweep - (36 * r * r + 22 * r ** 3 + 18 * r ** 7) * roll
  const slope = ((72 * r + 66 * r * r + 126 * r ** 6) / 305) * roll
  return { depth, slope }
}
// Cross-car sections in drawing mm. Signed s is the fraction of the half width.
// End panels and the corner skins consume the same rails, including their stations.
function face(end: number, s: number, y: number): V {
  if (end > 0) {
    const x = 780 * s
    const z = noseSection(s, y).depth - fogPocket(x, y)
    // Draw back the inboard lip around the lamp where it would overhang
    // the retaining ring. The outboard side still follows the fender sweep.
    const radius = Math.hypot(Math.abs(x) - 618, y - 591)
    const t = Math.min(1, Math.max(0, (176 - radius) / 26))
    const overhang = z - 1900
    const recess = 0.5 * (overhang + Math.hypot(overhang, 6))
    return [x, y, z - recess * fade(t)]
  }
  const sweep = 10 * s ** 2 + 27 * s ** 4 + 35 * s ** 8
  const crown = 11 * Math.max(0, (y - 635) / 65) ** 2
  return [760 * s, y, -1980 + sweep + crown]
}
function apron(end: number, s: number, t: number): V {
  const x = s * (end > 0 ? 780 : 760)
  const z = end > 0 ? noseSection(s, 390).depth : face(end, s, 390)[2]
  const rise = end > 0 ? 68 * t + 82 * t ** 2 + 28 * t ** 3 : 70 * t + 130 * t ** 2 - 22 * t ** 3
  return [
    x + 16 * s ** 3 * Math.sin(pi * t) ** 2,
    212 + rise,
    mix(end * 1594, z, 2 * t - t * t) - (end > 0 ? fogPocket(x, 212 + rise) : 0),
  ]
}
function cubic(a: number, b: number, c: number, d: number, t: number) {
  const k = 1 - t
  return a * k ** 3 + 3 * t * k * (b * k + c * t) + d * t ** 3
}
function skin(x: number, z: number): V {
  return [
    x,
    hood(z) +
      (11 + 2.8 * Math.exp(-(((z - 1460) / 180) ** 2))) * (1 - (x / 652.5) ** 2) +
      5 * Math.exp(-(((Math.abs(x) - 407) / 66) ** 2)),
    z,
  ]
}
const jamb = 442
function lipHeight(s: number) {
  return 695 + 53 * Math.sin((Math.min(1, (Math.abs(s) * 780) / jamb) * pi) / 2) ** 2
}
// Concentrate the final few rows at the steeper radius above the headlamps.
const curl = (v: number) => v + 0.32 * v * v * (1 - v) * (3 - 2 * v)
function leading(s: number, v: number): V {
  const t = curl(v)
  const [x0, h, z0] = skin(652.5 * s, 1604)
  const [x1, y, z] = face(1, s, lipHeight(s))
  const front = (z - z0) * 0.45
  const slope = (skin(x0, z0 + 1)[1] - skin(x0, z0 - 1)[1]) * 0.5
  const lean = noseSection(s, y).slope
  const fall = (h - y) * 0.43
  return [
    mix(x0, x1, t * t * (3 - 2 * t)),
    cubic(h, h + front * slope, y + fall, y, t),
    cubic(z0, z0 + front, z - fall * lean, z, t),
  ]
}
export function deck(s: number, t: number): V {
  const [x, y, z] = face(-1, s, 700)
  const h = 810 - 20 * s * s
  return [
    mix(656 * s, x, t * t * (3 - 2 * t)),
    cubic(h, h - 43, y + 42, y, t),
    cubic(-1880, -1926 + 39 * s * s, z + (42 * 22) / 65, z, t),
  ]
}
// u climbs from the folded sill to the hood or deck. s = 1 is the outer
// rail. Neighbouring stations on the same pressing give the corner its tangent.
export function endRail(end: number, u: number, s = 1): V {
  if (u < 0.25) return apron(end, s, u * 4)
  if (u < 0.75) return face(end, s, mix(390, end > 0 ? 748 : 700, (u - 0.25) * 2))
  return end > 0 ? leading(s, 4 * (1 - u)) : deck(s, 4 * (1 - u))
}
function lamp(car: Car, side: number, aux: boolean) {
  const { ring, lathe, tube, ball, surface } = car.group(
    (side < 0 ? 'Left' : 'Right') + (aux ? 'Fog' : 'Light'),
  )
  const x = side * (aux ? 425 : 618),
    y = aux ? 406 : 591,
    z = aux ? 1940 : 1900,
    r = aux ? 66 : 133
  const c = (h: number): V => [x, y, z + h]
  const rim: V = [pi / 2, 0, 0]
  lathe(
    'Bucket',
    'dark',
    c(0),
    [
      [0.1, -120],
      [r * 0.9, -84],
      [r + 11, -61],
      [r + 10, 5],
      [r, 8],
      [r - 4, -40],
      [0.1, -60],
    ],
    rim,
    72,
  )
  if (aux) {
    // Stand the auxiliary light proud of its recessed pod on a turned lip.
    lathe(
      'Mount',
      'alloy',
      c(0),
      [
        [76, -42],
        [79, -35],
        [80, 1],
        [78, 5],
        [74, 6],
        [74, -39],
      ],
      rim,
      72,
      true,
    )
  }
  ring('Seal', 'ink', c(4), r + 3, aux ? 6 : 10)
  ring('Bezel', 'chrome', c(8), r - 2, aux ? 5 : 9)
  ring('Reflector', 'alloy', c(car.kit ? 1 : 6), r - 11, 4)
  lathe(
    'Bowl',
    aux ? 'gold' : 'chrome',
    c(0),
    [
      [0.1, -52],
      [r * 0.41, -42],
      [r * 0.76, -19],
      [r - 11, 3],
    ],
    rim,
    72,
  )
  if (car.kit) {
    // The rear socket emerges through the reflector. A crimped retaining collar
    // and the rounded glare shield cover the bulb base.
    const k = aux ? 0.55 : 1
    lathe(
      'Socket',
      'steel',
      c(0),
      [
        [0.1, -54],
        [25 * k, -54],
        [27 * k, -41],
        [22 * k, -38],
        [20 * k, -31],
        [17 * k, -27],
        [0.1, -27],
      ],
      rim,
      64,
    )
    ring('Ferrule', 'brass', c(-34), 21 * k, 2.2 * k)
    ball('Bulb', aux ? 'amber' : 'bulb', c(-22), [14 * k, 14 * k, 13])
    for (const d of [-1, 1])
      tube(
        'Support' + d,
        'steel',
        [
          [x + 38 * k * d, y, z - 45],
          [x + 23 * k * d, y, z - 12],
          [x + 17 * k * d, y, z - 7],
        ],
        1.5 * k,
      )
    lathe(
      'Shield',
      'alloy',
      c(-10),
      [
        [18 * k, -4],
        [17 * k, 2],
        [12 * k, 5],
        [5 * k, 7],
      ],
      rim,
      48,
    )
    ring('Edge', 'chrome', c(-11), 18 * k, 1.1 * k)
  } else ball('Bulb', aux ? 'amber' : 'bulb', c(-25), [r * 0.24, r * 0.24, 19])
  const rad = r - 9
  // A shallow domed lens, sampled once. The flutes sit inside the cover.
  surface(
    'Cover',
    'lens',
    (u, v) => {
      const a = (u - 0.5) * 2,
        b = (v - 0.5) * 2
      const h = a * Math.sqrt(1 - b * b * 0.5),
        k = b * Math.sqrt(1 - a * a * 0.5)
      // Press the twenty-one ribs into a single optical sheet. Fade them out at the seat.
      const fade = Math.min(1, Math.max(0, (1 - h * h - k * k) * 8))
      const flute = car.kit ? 0.55 * (0.5 + 0.5 * Math.cos(h * 22 * Math.PI)) * fade : 0
      return [x + rad * h, y + rad * k, z + 8 + (1 - h * h - k * k) * 14 + flute]
    },
    car.kit ? 176 : 32,
    car.kit ? 56 : 32,
    true,
  )
  if (car.kit) return
  for (let i = -10; i <= 10; i++) {
    const h = i / 11
    const l = Math.sqrt(1 - h * h)
    tube(
      'Flute' + (i + 10),
      aux ? 'gold' : 'flute',
      curve((u) => {
        const k = (u * 2 - 1) * l
        return [x + rad * h, y + rad * k, z + 3 + 13 * (1 - h * h - k * k)]
      }, 10),
      aux ? 1.25 : 1.7,
      5,
    )
  }
  for (let i = -1; i <= 1; i++)
    tube(
      'Wire' + (i + 1),
      'flute',
      [
        [x - rad * 0.91, y + i * 0.25 * r, z + 2],
        [x + rad * 0.91, y + i * 0.25 * r, z + 2],
      ],
      1.5,
      5,
    )
}
// The rim follows a circular optical bore, but its depth turns with the wing.
// Rectangle corners are stations so the patch meets both apron and hood edge.
function aperture(side: number, u: number, v: number): V {
  const i = (((u * 148) % 148) + 148) % 148
  const x = i <= 48 ? 780 : i < 74 ? 780 - 13 * (i - 48) : i <= 122 ? jamb : jamb + 13 * (i - 122)
  const y =
    i <= 48 ? mix(390, 748, i / 48) : i < 74 ? 748 : i <= 122 ? mix(748, 390, (i - 74) / 48) : 390
  // Follow the circular die with concentric rows. Uniform radial fractions on
  // a rectangular perimeter would cross the fillet at a different row in every column.
  const span = Math.hypot(x - 618, y - 591)
  const roll = Math.min(178, 147 + 0.65 * (span - 147))
  const radius = v < 0.5 ? mix(147, roll, 2 * v) : mix(roll, span, 2 * v - 1)
  const scale = radius / span
  return face(1, (side * (618 + (x - 618) * scale)) / 780, 591 + (y - 591) * scale)
}
// At the four corners of the annulus, consecutive UV samples turn through
// 90°. Differentiate the actual stamping in Cartesian coordinates there and
// throughout the seat so normals follow its geometry independently of the UV cut.
function fairing(side: number) {
  const mesh = sheetMesh('seat', {
    columns: 148,
    rows: 44,
    at: (u, v) => mm(aperture(side, side > 0 ? u : 1 - u, v)),
  })
  const normals = new Float32Array(mesh.positions.length)
  const depth = (x: number, y: number) => face(1, x / 780, y)[2]
  const h = 0.01
  for (let i = 0; i < normals.length; i += 3) {
    const x = mesh.positions[i] * 1000,
      y = mesh.positions[i + 1] * 1000
    const a = depth(x - h, y) - depth(x + h, y)
    const b = depth(x, y - h) - depth(x, y + h)
    const length = Math.hypot(a, b, 2 * h)
    normals.set([a / length, b / length, (2 * h) / length], i)
  }
  return { ...mesh, normals }
}
function frontEnd(car: Car) {
  const front = car.group('Front')
  for (const side of [-1, 1]) {
    lamp(car, side, false)
    lamp(car, side, true)
    front.add('Fairing' + side, 'body', () => fairing(side))
    // The round projector sits square to the road while its outer mounting
    // flange follows the swept fender. Roll the exposed rim back into the seat.
    const flange = (u: number, v: number): V => {
      const [x, y] = aperture(side, u, 0)
      const at = (r: number): V =>
        face(1, (side * 618 + ((x - side * 618) * r) / 147) / 780, 591 + ((y - 591) * r) / 147)
      const [px, py] = at(cubic(153, 152, 148, 141, v))
      const z = at(153)[2]
      return [px, py, cubic(z - 1, mix(z, 1902, 0.54), 1907, 1908, v)]
    }
    front.surface('Retainer' + side, 'alloy', flange, 148, 12, side > 0)
    front.tube(
      'Gasket' + side,
      'ink',
      curve((u) => flange(u, 0), 148),
      3.2,
      8,
    )
    front.box('FogStay' + side, 'dark', [side * 425, 482, 1930], [44, 23, 26], 6)
    // Follow the apron at a constant section height. Both ends turn inboard
    // and meet the panel instead of projecting a flat bar through a curved skin.
    const bumper = (t: number, d: number): V => {
      const [x, y, z] = apron(1, side * mix(0.66, 0.94, t), 0.78)
      return [x, y, z + d - 22 * (2 * t - 1) ** 8]
    }
    front.tube(
      'Overrider' + side,
      'chrome',
      curve((t) => bumper(t, 0), 32),
      14,
      16,
    )
    front.tube(
      'Insert' + side,
      'ink',
      curve((t) => bumper(t, 12), 32),
      5,
      10,
    )
  }
  const header = (x: number, v: number) => face(1, x / 780, mix(lipHeight(x / 780), 636, v))
  front.surface('Header', 'body', (u, v) => header(mix(-jamb, jamb, u), v), 68, 16)
  front.surface('Valance', 'body', (u, v) => apron(1, 2 * u - 1, v), 120, 24, true)
  front.surface(
    'Divider',
    'body',
    (u, v) => {
      const a = 2 * u - 1
      const [x, y, z] = face(1, (a * (10 + 10 * (2 * v - 1) ** 4)) / 780, 390 + 246 * v)
      return [x, y, z - 43 * a ** 4]
    },
    16,
    32,
    true,
  )
  // A rolled crossbar supports both auxiliary pods above the recessed lower intakes.
  front.surface(
    'Crossbar',
    'body',
    (u, v) => {
      // Turn each end around the auxiliary lens, clear of the main aperture.
      const run = (2 * u - 1) * (425 + 103 * pi * 0.6)
      const angle = Math.max(0, (Math.abs(run) - 425) / 103)
      const a = 2 * pi * v
      const bead = 7 * Math.sin(a)
      const x = Math.abs(run) <= 425 ? run : Math.sign(run) * (425 + (103 + bead) * Math.sin(angle))
      const y = 406 + (88 + bead) * Math.cos(angle)
      const z = noseSection(x / 780, 390).depth - 38 * Math.max(0, (angle - pi / 2) / (0.1 * pi)) ** 2
      return [x, y, z - 4 * Math.exp(-((x / 204) ** 2)) - 31 * (1 - Math.cos(a))]
    },
    140,
    18,
    true,
  )
  const badge = face(1, 0, 550)[2]
  front.box('DividerWeb', 'grille', [0, 510, 1922], [19, 256, 69], 8)
  front.ring('Medallion', 'chrome', [0, 550, badge + 1], 27, 3)
  front.ball('Badge', 'ivory', [0, 550, badge + 1], [26, 26, 3])
  front.box('BadgeBar', 'body', [0, 550, badge + 2], [30, 5, 1.6], 0.7)
  // Four walls of the intake share each corner, including the inward roll.
  // The wide edge follows the pressing. All four inner edges meet the frame.
  for (const side of [-1, 1]) {
    front.surface(
      'Jamb' + side,
      'body',
      (u, v) => {
        const x = side * (jamb - 12 * u)
        const y = mix(390, 636, v)
        const [, , z] = face(1, (side * jamb) / 780, y)
        return [x, mix(390 + 8 * u, 636 - 8 * u, v), mix(z, 1905, u * (2 - u))]
      },
      8,
      33,
      side < 0,
    )
    const y = side > 0 ? 636 : 390
    front.surface(
      'Reveal' + side,
      'body',
      (u, v) => {
        const s = 2 * u - 1
        const [, , z] = face(1, (s * jamb) / 780, y)
        return [s * (jamb - 12 * v), y - side * 8 * v, mix(z, 1905, v * (2 - v))]
      },
      68,
      8,
      side < 0,
    )
  }
  front.box('Cooler', 'ink', [0, 512, 1870], [910, 270, 49], 18)
  const outline = (d: number) => {
    const points: V[] = []
    for (let i = 0; i < 4; i++) {
      const x = i === 0 || i === 3 ? 405 : -405
      const y = i < 2 ? 604 : 422
      for (let j = 0; j <= 10; j++) {
        const a = ((i + j / 10) * pi) / 2
        points.push([x + (19 + d) * Math.cos(a), y + (19 + d) * Math.sin(a), 1907])
      }
    }
    return [...points, points[0]]
  }
  front.tube('Frame', 'ink', outline(2), 8)
  front.tube(
    'Trim',
    'chrome',
    outline(3).map(([x, y, z]) => [x, y, z + 7]),
    3.2,
  )
  for (let i = 0; i < 11; i++) {
    front.box('Louver' + i, 'grille', [0, 412 + i * 20, 1901], [838, 8, 24], 3, [-0.21, 0, 0])
    front.box('Edge' + i, 'steel', [0, 413 + i * 20, 1915], [836, 1.5, 2], 0.6)
  }
  for (let i = -4; i <= 4; i++)
    front.box('Stay' + (i + 4), 'grille', [i * 95, 513, 1896], [6, 236, 15], 2)
  const bonnet = car.group('Bonnet')
  bonnet.surface(
    'Panel',
    'body',
    (u, v) => {
      const n = 26 * v
      return skin(
        mix(-652.5, 652.5, u),
        n <= 1 ? 770 + 56 * n : n <= 25 ? 826 + (n - 1) * 32 : 1594 + (n - 25) * 10,
      )
    },
    120,
    26,
  )
  for (const side of [-1, 1]) {
    bonnet.tube(
      'Gap' + side,
      'ink',
      curve((t) => skin(side * 654.25, mix(770, 1594, t))),
      1.7,
      8,
    )
    bonnet.surface('Wrap' + side, 'body', (u, v) => leading(side * u, v), 60, 24, side < 0)
    // Stripes use the same physical X distance on the flaring bonnet.
    const stripe = (u: number) => side * 50.5 + (u - 0.5) * 57
    bonnet.surface(
      'Stripe' + side,
      'ivory',
      (u, v) => {
        const [x, y, z] = skin(stripe(u), mix(770, 1604, v))
        return [x, y + 1.3, z]
      },
      4,
      40,
    )
    bonnet.surface(
      'WrapStripe' + side,
      'ivory',
      (u, v) => {
        const t = curl(v)
        const [x, y, z] = leading(stripe(u) / mix(652.5, 780, t * t * (3 - 2 * t)), v)
        return [x, y + 1.3 * (1 - v ** 4), z + 1.4 * v ** 2]
      },
      4,
      24,
    )
    bonnet.surface(
      'NoseStripe' + side,
      'ivory',
      (u, v) => {
        const [x, y, z] = header(stripe(u), v)
        return [x, y, z + 1.4]
      },
      4,
      16,
    )
  }
  bonnet.tube(
    'FrontGap',
    'ink',
    curve((u) => skin(mix(-652.5, 652.5, u), 1604), 120),
    1.8,
    8,
  )
}
function rearEnd(car: Car) {
  const rear = car.group('Rear')
  rear.surface('DeckReturn', 'body', (u, v) => deck(2 * u - 1, v), 48, 24, true)
  rear.surface('Boot', 'body', (u, v) => face(-1, 2 * u - 1, mix(390, 700, v)), 48, 48)
  rear.surface('Apron', 'body', (u, v) => apron(-1, 2 * u - 1, v), 48, 24)
  rear.tube(
    'Brightwork',
    'chrome',
    curve((t) => {
      const [x, y, z] = apron(-1, (2 * t - 1) * 0.96, 0.89)
      return [x, y, z + 7]
    }),
    9,
  )
  rear.tube(
    'DeckReveal',
    'ink',
    curve((t) => deck(2 * t - 1, 0.68)),
    2,
  )
  rear.box('Plate', 'ink', [0, 527, -1981], [406, 133, 14], 7)
  for (const side of [-1, 1]) {
    const [x, y, z] = face(-1, (side * 615) / 760, 578)
    rear.box('TailSeal' + side, 'ink', [x, y, z + 5], [214, 157, 48], 22, [0, -side * 0.23, 0])
    for (const i of [-1, 1]) {
      const pos: V = [x + i * 46, y, z - 20 + side * i * 11]
      rear.ring('LightRing' + side + i, 'chrome', pos, 41, 6, [0, -side * 0.23, 0])
      rear.ball('Tail' + side + i, side === i ? 'amber' : 'red', pos, [39, 39, 16], [0, -side * 0.23, 0])
    }
    // Closed axle-side silencer, hanging pipe and rolled outlet form one load
    // path to the floor. Keep the open bore dark behind the stainless lip.
    const outlet = side * 498
    rear.box('Silencer' + side, 'dark', [outlet, 206, -1494], [156, 84, 192], 35)
    rear.lathe(
      'Exhaust' + side,
      'steel',
      [outlet, 196, -1820],
      [
        [23, -150],
        [27, -150],
        [30, -147],
        [31, -142],
        [31, -68],
        [26, -58],
        [26, 255],
        [23, 255],
      ],
      [pi / 2, 0, 0],
      48,
      true,
    )
    rear.lathe(
      'Liner' + side,
      'ink',
      [outlet, 196, -1820],
      [
        [22.8, -146],
        [22.8, 44],
        [0.1, 44],
      ],
      [pi / 2, 0, 0],
      48,
    )
    rear.ring('Collar' + side, 'alloy', [outlet, 196, -1733], 27, 3)
    rear.box('Hanger' + side, 'dark', [outlet, 231, -1733], [19, 38, 14], 5)
  }
}
export function nose(car: Car) {
  frontEnd(car)
  rearEnd(car)
  const { box } = car.group('Bonnet')
  for (const { id, size } of undertrays) box(id, 'liner', [0, floorHeight, 0], size, 10, Z)
}
