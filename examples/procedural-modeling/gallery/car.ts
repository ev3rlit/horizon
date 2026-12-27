import { radialSites } from '../../../packages/engine/src/modeling/index.js'
import { box, lathe, orb, pipe, rod, type Piece, type V } from './kit.js'

const enamel = '#119C96'
const trim = '#086563'
const ivory = '#FFF0CD'
const rubber = '#1E252E'
const glass = '#1F4257'
const silver = '#BCCED2'
const coral = '#E25432'
const sides = [-1, 1] as const
type Side = (typeof sides)[number]
const tire = 0.326
const halfTrack = 0.74
const halfBase = 1.03
const sideId = (side: Side) => (side < 0 ? 'Left' : 'Right')

// A wheel's local +Y is its outboard axle. All trim shares the tire's steering pivot.
function wheel(side: Side, front: boolean, steering: number): Piece[] {
  const key = (front ? 'front' : 'rear') + sideId(side)
  const theta = front ? steering : 0
  const c = Math.cos(theta),
    s = Math.sin(theta)
  const rotation: V = [0, theta, (-side * Math.PI) / 2]
  const at = (y: number, x = 0, z = 0): V => [
    side * (halfTrack + y * c) + z * s,
    tire - side * x,
    (front ? halfBase : -halfBase) - side * y * s + z * c,
  ]
  const vents = radialSites(
    Array.from({ length: 8 }, (_, i) => 'Vent' + i),
    0.139,
  )
  return [
    lathe(
      key + 'Tire',
      [
        [0, -0.104],
        [0.243, -0.104],
        [0.287, -0.115],
        [0.317, -0.09],
        [tire, -0.067],
        [tire, 0.067],
        [0.317, 0.09],
        [0.287, 0.115],
        [0.24, 0.122],
        [0.2, 0.109],
        [0, 0.109],
      ],
      rubber,
      at(0),
      rotation,
      32,
    ),
    lathe(
      key + 'Rim',
      [
        [0, 0],
        [0.213, 0],
        [0.213, 0.013],
        [0.195, 0.023],
        [0, 0.023],
      ],
      silver,
      at(0.104),
      rotation,
      32,
    ),
    lathe(
      key + 'Disc',
      [
        [0, 0],
        [0.184, 0],
        [0.184, 0.012],
        [0.145, 0.023],
        [0.087, 0.024],
        [0, 0.04],
      ],
      ivory,
      at(0.125),
      rotation,
      24,
    ),
    ...vents.map(({ id, position: [x, , z] }) =>
      lathe(
        key + id,
        [
          [0, 0],
          [0.026, 0],
          [0.026, 0.018],
          [0, 0.018],
        ],
        rubber,
        at(0.132, x, z),
        rotation,
        10,
      ),
    ),
    lathe(
      key + 'Hub',
      [
        [0, 0],
        [0.084, 0],
        [0.081, 0.022],
        [0.068, 0.033],
        [0, 0.033],
      ],
      silver,
      at(0.147),
      rotation,
      12,
    ),
    lathe(
      key + 'Cap',
      [
        [0, 0],
        [0.049, 0],
        [0.043, 0.013],
        [0, 0.013],
      ],
      coral,
      at(0.177),
      rotation,
      12,
    ),
  ]
}

function body(): Piece[] {
  return [
    box('chassis', [0.8, 0.4, 3.13], rubber, [0, 0.43, 0], 0.06),
    box('body', [1.47, 0.61, 1.303], enamel, [0, 0.535, 0], 0.06),
    box('belt', [1.475, 0.186, 3.205], enamel, [0, 0.751, 0], 0.066),
    box('bonnet', [1.054, 0.094, 0.942], enamel, [0, 0.848, 1.074], 0.046),
    box('bootHandle', [0.249, 0.039, 0.059], silver, [0, 0.709, -1.654], 0.015),
    box('registrationTrim', [0.566, 0.172, 0.042], silver, [0, 0.517, -1.659], 0.016),
    box('registration', [0.525, 0.132, 0.022], rubber, [0, 0.517, -1.68], 0.009),
    ...sides.flatMap((end) => {
      const key = end > 0 ? 'nose' : 'tail'
      return [
        box(key + 'Panel', [1.47, 0.586, 0.25], enamel, [0, 0.523, end * 1.528], 0.085),
        rod(
          key + 'Axle',
          [-halfTrack, tire, end * halfBase],
          [halfTrack, tire, end * halfBase],
          0.059,
          rubber,
        ),
        box(key + 'Bumper', [1.59, 0.106, 0.15], silver, [0, 0.317, end * 1.663], 0.045),
        ...sides.map((side) =>
          box(
            key + 'Stop' + sideId(side),
            [0.093, 0.16, 0.157],
            rubber,
            [side * 0.507, 0.317, end * 1.683],
            0.027,
          ),
        ),
      ]
    }),
  ]
}

// Wiper tips follow the slope of the windscreen's outer face.
function cabin(): Piece[] {
  const rake = 0.356
  const screen = (x: number, y: number): V => [
    x,
    y,
    0.618 + 0.062 / Math.cos(rake) - (y - 1.098) * Math.tan(rake),
  ]
  return [
    box('cabin', [1.342, 0.546, 1.676], glass, [0, 1.101, -0.266], 0.093),
    box('windscreen', [1.289, 0.55, 0.114], glass, [0, 1.098, 0.618], 0.044, [-rake, 0, 0]),
    box('backlight', [1.293, 0.548, 0.102], glass, [0, 1.099, -1.119], 0.042, [0.202, 0, 0]),
    box('gutter', [1.481, 0.081, 1.81], trim, [0, 1.371, -0.276], 0.039),
    box('roof', [1.464, 0.127, 1.803], ivory, [0, 1.418, -0.276], 0.06),
    ...sides.flatMap((s) => {
      const id = sideId(s)
      const x = s * 0.275
      return [
        rod('wiperArm' + id, screen(x + 0.146, 0.892), screen(x, 0.98), 0.012, silver, 8),
        rod('blade' + id, screen(x + 0.208, 0.938), screen(x - 0.208, 1.022), 0.015, rubber, 8),
        rod('windshieldPost' + id, [s * 0.652, 0.817, 0.723], [s * 0.632, 1.379, 0.514], 0.071, enamel),
        rod('rearPost' + id, [s * 0.643, 0.804, -1.195], [s * 0.636, 1.387, -1.075], 0.1, enamel),
        box('divider' + id, [0.077, 0.543, 0.077], enamel, [s * 0.654, 1.09, -0.418], 0.015),
        box('sill' + id, [0.075, 0.048, 1.93], silver, [s * 0.685, 0.846, -0.233], 0.016),
        rod('mirrorArm' + id, [s * 0.645, 0.883, 0.533], [s * 0.822, 0.972, 0.518], 0.022, silver, 8),
        orb('mirror' + id, [0.112, 0.079, 0.062], ivory, [s * 0.865, 0.993, 0.511]),
        box('handle' + id, [0.054, 0.041, 0.169], silver, [s * 0.745, 0.754, -0.374], 0.016),
      ]
    }),
  ]
}

function fenders(side: Side): Piece[] {
  const suffix = sideId(side)
  return [
    ...sides.flatMap((end) => {
      const key = (end > 0 ? 'front' : 'rear') + suffix
      const arc = (radius: number, x: number) =>
        Array.from({ length: 19 }, (_, i): V => {
          const a = -0.18 + (i / 18) * (Math.PI + 0.36)
          return [side * x, tire + radius * Math.sin(a), end * halfBase + radius * Math.cos(a)]
        })
      return [
        pipe(key + 'Arch', arc(0.435, 0.72), 0.079, enamel),
        pipe(key + 'Lip', arc(0.393, 0.778), 0.032, trim),
      ]
    }),
    box('rocker' + suffix, [0.078, 0.09, 1.32], trim, [side * 0.722, 0.268, 0], 0.026),
    box('flash' + suffix, [0.021, 0.043, 1.277], ivory, [side * 0.735, 0.352, 0], 0.009),
    rod('plate' + suffix, [side * 0.727, 0.56, 0.083], [side * 0.75, 0.56, 0.083], 0.207, ivory, 32),
    box('digitTop' + suffix, [0.015, 0.04, 0.157], rubber, [side * 0.751, 0.663, 0.083], 0.005),
    box('digitLeg' + suffix, [0.015, 0.226, 0.042], rubber, [side * 0.752, 0.544, 0.097], 0.005, [
      -side * 0.413,
      0,
      0,
    ]),
  ]
}

function lights(): Piece[] {
  const headlamp: V = [Math.PI / 2, 0, 0]
  return [
    box('grille', [0.805, 0.317, 0.083], rubber, [0, 0.569, 1.646], 0.039),
    ...Array.from({ length: 5 }, (_, i) =>
      box('slat' + i, [0.74, 0.018, 0.021], silver, [0, 0.459 + i * 0.055, 1.688], 0.006),
    ),
    box('badge', [0.153, 0.046, 0.037], silver, [0, 0.761, 1.628], 0.014),
    ...sides.flatMap((s) => {
      const id = sideId(s)
      const head = (z: number): V => [s * 0.554, 0.658, z]
      const fog = (z: number): V => [s * 0.256, 0.453, z]
      return [
        box('racingStripe' + id, [0.122, 0.019, 0.887], ivory, [s * 0.136, 0.888, 1.074], 0.007),
        lathe(
          'bezel' + id,
          [
            [0, 0],
            [0.187, 0],
            [0.187, 0.105],
            [0.164, 0.137],
            [0, 0.137],
          ],
          silver,
          head(1.565),
          headlamp,
          24,
        ),
        lathe(
          'lamp' + id,
          [
            [0, 0],
            [0.148, 0],
            [0.144, 0.038],
            [0.107, 0.06],
            [0, 0.073],
          ],
          '#FFF5BE',
          head(1.694),
          headlamp,
          24,
        ),
        rod('indicator' + id, [s * 0.57, 0.433, 1.636], [s * 0.57, 0.433, 1.69], 0.056, '#FF9526'),
        rod('fogCase' + id, fog(1.664), fog(1.798), 0.12, rubber, 20),
        rod('fogLight' + id, fog(1.787), fog(1.819), 0.096, '#FFBE36', 20),
        box('taillight' + id, [0.158, 0.27, 0.077], coral, [s * 0.555, 0.584, -1.657], 0.032),
        box('reflector' + id, [0.139, 0.065, 0.02], ivory, [s * 0.555, 0.573, -1.692], 0.009),
      ]
    }),
  ]
}

/** Steer both front wheel assemblies about their centres. The model faces +Z, in metres. */
export function car(steering = 0): Piece[] {
  if (!Number.isFinite(steering) || Math.abs(steering) > 0.55)
    throw RangeError('Steering must be in [-0.55, 0.55] rad')
  return [
    ...body(),
    ...cabin(),
    ...lights(),
    ...sides.flatMap((side) => [
      ...fenders(side),
      ...wheel(side, true, steering),
      ...wheel(side, false, steering),
    ]),
  ]
}
