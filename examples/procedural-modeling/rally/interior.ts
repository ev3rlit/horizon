import { BoxGeometry, CircleGeometry, Quaternion, Vector3, Ray, Matrix4 } from 'three'
import { mergeMeshes, type MeshPart } from '../../../packages/rendering/src/host'
import { type Car, type V, mm, pi, shape, transform, Z } from './parts'

type Group = ReturnType<Car['group']>
const { cos, sin } = Math
// Tiny strokes share one draw per material and gauge. Local dimensions are millimetres.
function marks(
  g: Group,
  id: string,
  role: string,
  make: (line: (from: V, to: V, width: number, depth?: number) => void) => void,
) {
  g.add(id, role, () => {
    const mesh = shape(new BoxGeometry(1, 1, 1))
    const parts: MeshPart[] = []
    make((a, b, width, depth = width) => {
      const delta = new Vector3(...b).sub(new Vector3(...a))
      const length = delta.length()
      const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), delta.normalize())
      parts.push({
        mesh,
        position: mm([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]),
        scale: [width, length, depth],
        rotation: q.toArray(),
      })
    })
    return mergeMeshes(id, parts)
  })
}

// Cast towards the manufactured bolster in the seat frame, including its rake and the rounded ends.
export function stitchBed(car: Car, id: string, frame: Matrix4, axis: 1 | 2) {
  const part = car.parts.find((p) => p.id === id)!
  const { positions, indices } = part.mesh
  const m = frame.clone().invert().multiply(part.local)
  const vertices = Array.from({ length: positions.length / 3 }, (_, j) =>
    new Vector3()
      .fromArray(positions, 3 * j)
      .applyMatrix4(m)
      .multiplyScalar(1000),
  )
  const ray = new Ray(new Vector3(), new Vector3().setComponent(axis, -1)),
    hit = new Vector3()
  return (p: V) => {
    ray.origin.fromArray(p).setComponent(axis, 200)
    let depth = -Infinity
    for (let i = 0; i < indices.length; i += 3) {
      if (
        ray.intersectTriangle(
          vertices[indices[i]],
          vertices[indices[i + 1]],
          vertices[indices[i + 2]],
          false,
          hit,
        )
      )
        depth = Math.max(depth, hit.getComponent(axis))
    }
    if (!Number.isFinite(depth)) throw Error('Thread outside substrate ' + id)
    return depth
  }
}

function seats(car: Car, side: number) {
  const tag = side < 0 ? 'SeatLeft' : 'SeatRight'
  const frame = transform([365 * side, 405, -270])
  const g = car.group(tag, 'body', frame)
  const reclined = frame.clone().multiply(transform([0, 0, -162], [-0.23, 0, 0]))
  const back = car.group(tag + 'Back', 'body', reclined)
  for (const s of [-1, 1]) {
    g.box('Rail' + s, 'alloy', [s * 161, -159, 0], [29, 82, 417], 7)
    g.box('Slide' + s, 'rubber', [s * 161, -119, 0], [36, 29, 456], 7)
    g.box('Cheek' + s, 'saddle', [s * 201, 8, 21], [113, 147, 496], 53, [-0.03, s * 0.027, 0])
    back.box('Wing' + s, 'saddle', [s * 198, 220, 7], [118, 498, 211], 56, [-0.04, 0, s * 0.066])
    back.tube(
      'Support' + s,
      'chrome',
      [
        [s * 78, 461, 0],
        [s * 78, 581, 0],
      ],
      8,
    )
    back.tube(
      'Welt' + s,
      'saddle',
      [
        [s * 163, 19, 109],
        [s * 153, 399, 94],
      ],
      3,
    )
  }
  g.box('Frame', 'leather', [0, -60, 2], [504, 124, 497], 54)
  back.box('Shell', 'leather', [0, 231, -28], [466, 526, 145], 68)
  // Separate raised panels on the cushion and back leave compression channels visible at grazing angles.
  for (let i = 0; i < 8; i++) {
    const q = i - 3.5
    if (car.kit) {
      // Two lofted upholstery panels with a 2 mm rolled transition into each compressed seam.
      const rise = (u: number, v: number) =>
        2 * Math.sin(Math.PI * v) ** 2 + 2 * Math.sin(Math.PI * u) ** 2
      g.surface(
        'Pad' + i,
        'leather',
        (u, v) => [
          326 * (u - 0.5),
          35 + 1.14 * (q + v - 0.5) ** 2 + rise(u, v),
          43 + 56 * (q + v - 0.5),
        ],
        32,
        12,
      )
      back.surface(
        'Pad' + i,
        'leather',
        (u, v) => [
          320 * (u - 0.5),
          43 + 56 * (i + v - 0.5),
          85 + 1.15 * (q + v - 0.5) ** 2 + rise(u, v),
        ],
        32,
        12,
        true,
      )
      continue
    }
    g.box('Pad' + i, 'leather', [0, 4 + q * q * 1.14, 43 + q * 56], [327, 65, 58], 20, [
      -0.042 * q,
      0,
      0,
    ])
    back.box('Pad' + i, 'leather', [0, 43 + i * 56, 50 + q * q * 1.15], [321, 58, 72], 22, [
      0.042 * q,
      0,
      0,
    ])
  }
  back.box('Headrest', 'leather', [0, 597, -5], [293, 168, 132], 54)
  back.box('HeadPad', 'saddle', [0, 597, 38], [284, 160, 85], 41)
  const stitch = (name: string, axis: 1 | 2) => {
    if (!car.kit) return (p: V) => p
    const bed = stitchBed(car, tag + name, axis === 1 ? frame : reclined, axis)
    return (p: V): V => new Vector3(...p).setComponent(axis, bed(p) - 0.18).toArray()
  }
  marks(back, 'Stitches', 'thread', (line) => {
    for (const s of [-1, 1]) {
      const wing = stitch('BackWing' + s, 2),
        head = stitch('BackHeadPad', 2)
      for (let i = 0; i < 58; i++) {
        const y = 18 + i * 7
        const p = (t: number): V => [s * (191 - 0.066 * (t - 220)), t, 113.3 - 0.04 * (t - 220)]
        line(wing(p(y)), wing(p(y + 4.5)), 1.75)
      }
      for (let i = 0; i < 14; i++) {
        const y = 550 + i * 7
        line(head([s * 97, y, 80.8]), head([s * 97, y + 4.5, 80.8]), 1.6)
      }
    }
  })
  marks(g, 'Stitches', 'thread', (line) => {
    for (const s of [-1, 1]) {
      const cheek = stitch('Cheek' + s, 1)
      for (let i = 0; i < 55; i++) {
        const z = -165 + i * 7
        const p = (t: number): V => [s * (193 + 0.027 * (t - 21)), 82 - 0.03 * (21 - t), t]
        line(cheek(p(z)), cheek(p(z + 4.5)), 1.7)
      }
    }
  })
  g.box('Buckle', 'rubber', [-side * 267, -36, -48], [35, 96, 62], 9, [0, 0, side * 0.1])
  g.box('Release', 'red', [-side * 271, 12, -48], [26, 10, 44], 4)
}

const segments = [
  'abcdef',
  'bc',
  'abdeg',
  'abcdg',
  'bcfg',
  'acdfg',
  'acdefg',
  'abc',
  'abcdefg',
  'abcdfg',
]
function dial(car: Car, name: string, x: number, r: number, maximum: number, reading: number) {
  const g = car.group('Dial' + name, 'body', transform([x, 864, 502], [0.19, 0, 0]))
  g.lathe(
    'Cup',
    'instrument',
    Z,
    [
      [r - 2, -1],
      [r + 2, -1],
      [r + 2, 42],
      [r - 2, 42],
    ],
    [pi / 2, 0, 0],
    48,
    true,
  )
  g.ring('Bezel', 'chrome', Z, r, 3.6)
  g.ring('Seal', 'rubber', [0, 0, 3], r - 5, 3.5)
  g.add(
    'Face',
    'instrument',
    () => shape(new CircleGeometry(r - 1, 64)),
    [0, 0, 9],
    [0, pi, 0],
    'dialFace' + r,
  )
  g.add(
    'Lens',
    'dialGlass',
    () => shape(new CircleGeometry(r - 2, 64)),
    [0, 0, -2],
    [0, pi, 0],
    'dialLens' + r,
  )
  const angle = (t: number) => pi * (t * 1.5 - 0.75)
  // The driver looks along +Z. Increasing screen X points towards local -X.
  const radial = (a: number, d: number, z: number): V => [-sin(a) * d, cos(a) * d, z]
  const major = r > 50 ? 10 : 5
  marks(g, 'Marks', 'ivory', (line) => {
    for (let i = 0; i <= major * 5; i++) {
      const a = angle(i / (major * 5))
      line(radial(a, r - 10, 8), radial(a, r - (i % 5 ? 14 : 19), 8), i % 5 ? 0.8 : 1.65, 0.6)
      if (i % 5 || r < 50) continue
      const label = String((maximum * i) / (major * 5))
      const [cx, cy] = radial(a, r - 28, 8)
      const strokes = [
        [0, 2, 1, 2],
        [1, 2, 1, 1],
        [1, 1, 1, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
        [0, 1, 0, 2],
        [0, 1, 1, 1],
      ]
      Array.from(label).forEach((digit, j) => {
        const at = (u: number, v: number): V => [
          cx - (j - (label.length - 1) / 2) * 6.2 - (u - 0.5) * 4,
          cy + (v - 1) * 4,
          8,
        ]
        for (const c of segments[Number(digit)]) {
          const [a, b, x, y] = strokes[c.charCodeAt(0) - 97]
          line(at(a, b), at(x, y), 0.92, 0.7)
        }
      })
    }
  })
  marks(g, 'Needle', 'red', (line) =>
    line(radial(angle(reading / maximum), -10, 4), radial(angle(reading / maximum), r - 13, 4), 2.8),
  )
  g.ball('Pin', 'chrome', [0, 0, 3.5], [5, 5, 3.5])
}

function steering(car: Car) {
  const c = car.group('Cabin')
  c.tube(
    'Shaft',
    'rubber',
    [
      [-367, 865, 290],
      [-367, 729, 582],
    ],
    41,
    28,
  )
  c.tube(
    'Indicator',
    'chrome',
    [
      [-390, 829, 389],
      [-535, 845, 383],
    ],
    6,
  )
  c.box('Stalk', 'rubber', [-539, 844, 384], [65, 25, 25], 10)
  const frame = transform([-367, 865, 290], [0.39, 0, 0])
  const g = car.group('WheelRim', 'body', frame)
  g.ring('Leather', 'leather', Z, 165, 16, Z, 88)
  marks(g, 'Thread', 'thread', (line) => {
    const at = (a: number): V => [152 * cos(a), 152 * sin(a), -9.7]
    for (let i = 0; i < 132; i++) line(at((i * pi) / 66), at(((i + 0.57) * pi) / 66), 1.8)
  })
  for (const [idx, theta] of [0.18, pi - 0.18, -pi / 2].entries()) {
    const spoke = car.group(
      'WheelRimSpoke' + idx,
      'body',
      frame.clone().multiply(transform(Z, [0, 0, theta])),
    )
    spoke.box('Arm', 'alloy', [95, 0, 1], [137, 38, 8], 3)
    for (let i = 0; i < 3; i++) {
      const center: V = [78 + 26 * i, 0, -3.1]
      spoke.ball('Inset' + i, 'instrument', center, [10 - i, 10 - i, 1])
      spoke.ring('Lip' + i, 'chrome', center, 10 - i, 0.95, Z, 24)
    }
  }
  g.ball('Boss', 'rubber', [0, 0, 9], [59, 59, 33])
  g.ring('Horn', 'alloy', [0, 0, -16], 45, 6)
  g.ball('Cap', 'leather', [0, 0, -17], [39, 39, 13])
  for (let i = 0; i < 6; i++)
    g.ball('Bolt' + i, 'instrument', [45 * cos((i * pi) / 3), 45 * sin((i * pi) / 3), -21], [3, 3, 2])
}

function controls(car: Car) {
  const c = car.group('Cabin')
  c.box('Dash', 'leather', [0, 724, 664], [1446, 243, 268], 50)
  c.box('Cowl', 'leather', [-367, 863, 650], [578, 221, 208], 65)
  c.box('Cluster', 'instrument', [-367, 863, 558], [547, 194, 64], 31, [0.19, 0, 0])
  c.box('GloveReveal', 'instrument', [371, 733, 528], [449, 157, 14], 6)
  c.box('GloveDoor', 'leather', [371, 733, 519], [438, 146, 14], 6)
  c.ring('GloveKey', 'chrome', [375, 771, 510], 13, 2.5)
  c.ball('GloveLock', 'alloy', [375, 771, 512], [10, 10, 6])
  for (const side of [-1, 1]) {
    c.ring('Vent' + side, 'chrome', [side * 672, 723, 527], 44, 3)
    c.ball('VentWell' + side, 'instrument', [side * 672, 723, 531], [43, 43, 8])
    for (let i = -2; i <= 2; i++)
      c.box(
        'Slat' + side + 'x' + i,
        'rubber',
        [side * 672, 723 + 14 * i, 520],
        [76 - 7 * Math.abs(i), 4, 13],
        1.8,
        [0.3, 0, 0],
      )
    c.box('CentreVent' + side, 'instrument', [side * 52, 777, 530], [97, 60, 17], 7)
    for (let i = 0; i < 4; i++)
      c.box('Fin' + side + 'x' + i, 'rubber', [side * 52, 756 + 14 * i, 518], [87, 4, 12], 1.5)
    c.box('Recess' + side, 'instrument', [side * 361, 844, 726], [260, 5, 39], 2)
  }
  for (let i = -2; i <= 2; i++) {
    c.ring('ToggleRing' + i, 'chrome', [40 * i, 673, 528], 11, 2)
    c.tube(
      'Toggle' + i,
      'alloy',
      [
        [40 * i, 673, 527],
        [40 * i, 680, 488],
      ],
      4,
    )
    c.ball('ToggleTip' + i, i === 0 ? 'red' : 'rubber', [40 * i, 680, 486], [7, 7, 10])
  }
  for (const [i, x] of [-498, -381, -263].entries()) {
    const g = car.group('Pedal' + i, 'body', transform([x, i === 2 ? 320 : 351, 616], [0.31, 0, 0]))
    const width = i === 2 ? 52 : 73,
      h = i === 2 ? 151 : 87
    g.box('Arm', 'rubber', [0, 96, 17], [15, 219, 18], 5)
    g.box('Plate', 'alloy', Z, [width, h, 15], 7)
    g.box('Pad', 'rubber', [0, 0, -8], [width - 7, h - 7, 8], 3)
    for (let j = -2; j <= 2; j++) g.box('Rib' + j, 'instrument', [j * 8, 0, -13], [3, h - 16, 4], 1.3)
  }
  const g = car.group('Console')
  g.box('Tunnel', 'carpet', [0, 275, 76], [216, 161, 1128], 57)
  g.ring('BootRing', 'alloy', [0, 357, 80], 75, 6, [pi / 2, 0, 0])
  g.lathe(
    'Boot',
    'rubber',
    [0, 355, 80],
    [
      [66, 0],
      [67, 8],
      [51, 15],
      [56, 23],
      [42, 30],
      [45, 39],
      [32, 46],
      [33, 56],
      [18, 60],
    ],
    Z,
    40,
  )
  g.tube(
    'Stick',
    'chrome',
    [
      [0, 402, 80],
      [0, 505, 80],
    ],
    8,
  )
  g.ball('Shifter', 'leather', [0, 505, 80], [31, 32, 31])
  g.tube(
    'Brake',
    'leather',
    [
      [-58, 354, -255],
      [-58, 415, -54],
    ],
    14,
  )
  g.tube(
    'Button',
    'chrome',
    [
      [-58, 415, -54],
      [-58, 418, -45],
    ],
    7,
  )
  c.tube(
    'MirrorArm',
    'rubber',
    [
      [0, 1296, 260],
      [0, 1193, 286],
    ],
    9,
  )
  c.box('MirrorRim', 'leather', [0, 1205, 270], [225, 74, 31], 14, [0, 0.13, 0])
  c.box('MirrorFace', 'chrome', [-2, 1205, 254], [209, 59, 8], 4, [0, 0.13, 0])
}

export function interior(car: Car) {
  const c = car.group('Cabin')
  c.box('Floor', 'carpet', [0, 203, -10], [1510, 22, 1626], 10)
  c.box('TailFloor', 'carpet', [0, 203, -1021], [972, 22, 414], 10)
  c.box('Firewall', 'carpet', [0, 408, 761], [1510, 441, 50], 20)
  c.box('RearWall', 'carpet', [0, 472, -1206], [972, 535, 57], 25)
  c.box('Shelf', 'leather', [0, 741, -1321], [1440, 60, 367], 29)
  for (const side of [-1, 1]) {
    seats(car, side)
    c.box('Mat' + side, 'rubber', [side * 363, 221, 365], [432, 16, 513], 7)
    marks(c, 'Grooves' + side, 'instrument', (line) => {
      for (let i = -15; i <= 15; i++)
        line([side * 363 + 12 * i, 229, 131], [side * 363 + 12 * i, 229, 600], 4, 4)
    })
  }
  const bench = car.group('Bench')
  bench.box('Seat', 'leather', [0, 365, -891], [1250, 124, 402], 56)
  bench.box('Back', 'leather', [0, 579, -1080], [1240, 450, 122], 56, [-0.2, 0, 0])
  for (const x of [-537, -180, 180, 537])
    bench.box('Rib' + x, 'saddle', [x, 593, -1024], [100, 400, 67], 31, [-0.2, 0, 0])
  controls(car)
  dial(car, 'Fuel', -576, 41, 1, 0.75)
  dial(car, 'Tach', -453, 73, 10, 3.2)
  dial(car, 'Speed', -281, 73, 200, 87)
  dial(car, 'Temp', -158, 41, 1, 0.43)
  steering(car)
}
