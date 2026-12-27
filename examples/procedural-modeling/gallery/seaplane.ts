import { box, lathe, orb, rod, type Piece, type V } from './kit.js'

const gold = '#FFB51E'
const orange = '#E4551D'
const blue = '#143550'
const glass = '#16627C'
const ivory = '#FFF4D7'
const alloy = '#718C9A'
const forward: V = [Math.PI / 2, 0, 0]
const axis = 1.66
const sides = [-1, 1] as const
type Side = (typeof sides)[number]

function airframe(): Piece[] {
  return [
    lathe(
      'fuselage',
      [
        [0, -4.08],
        [0.14, -4],
        [0.24, -3.42],
        [0.33, -2.78],
        [0.63, -1.24],
        [0.74, -0.7],
        [0.74, 1.32],
        [0.62, 2.04],
        [0, 2.04],
      ],
      gold,
      [0, axis, 0],
      forward,
      20,
      [1, 1, 0.93],
    ),
    box('cabin', [1.34, 1.01, 1.81], gold, [0, 2.27, 0.01], 0.13),
    box('windshield', [1.28, 0.725, 0.11], glass, [0, 2.384, 1.063], 0.045, [-0.51, 0, 0]),
    rod('divider', [0, 2.073, 1.298], [0, 2.716, 0.934], 0.029, gold, 8),
    box('tailplane', [3.38, 0.135, 1.0], gold, [0, 1.75, -3.49], 0.06),
    lathe(
      'rudder',
      [
        [0, 0],
        [0.78, 0],
        [0.58, 0.85],
        [0.38, 1.27],
        [0.28, 1.35],
        [0, 1.35],
      ],
      gold,
      [0, 1.68, -3.48],
      [-0.21, 0, 0],
      16,
      [0.18, 1, 1],
    ),
    lathe(
      'rudderCap',
      [
        [0, 0],
        [0.39, 0],
        [0.32, 0.13],
        [0.24, 0.16],
        [0, 0.16],
      ],
      orange,
      [0, 2.91, -3.744],
      [-0.21, 0, 0],
      16,
      [0.19, 1, 1],
    ),
    rod('tieFront', [-1.12, 0.54, 0.98], [1.12, 0.54, 0.98], 0.053, alloy, 10),
    rod('tieRear', [-1.12, 0.54, -1.04], [1.12, 0.54, -1.04], 0.053, alloy, 10),
  ]
}

function engine(): Piece[] {
  const hub = (z: number): V => [0, axis, z]
  const angle = 0.67
  return [
    lathe(
      'cowling',
      [
        [0, 0],
        [0.705, 0],
        [0.735, 0.065],
        [0.735, 0.47],
        [0.63, 0.6],
        [0, 0.6],
      ],
      blue,
      hub(1.71),
      forward,
      24,
    ),
    rod('cowlingBand', hub(1.84), hub(1.94), 0.74, ivory, 24),
    rod('coolerRim', hub(2.252), hub(2.328), 0.656, alloy, 24),
    rod('cooler', hub(2.32), hub(2.342), 0.57, '#15212C', 24),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = (2 * Math.PI * i) / 9
      return rod(
        'rocker' + i,
        [0.24 * Math.cos(a), axis + 0.24 * Math.sin(a), 2.339],
        [0.485 * Math.cos(a), axis + 0.485 * Math.sin(a), 2.339],
        0.052,
        slate,
        8,
      )
    }),
    rod('propShaft', hub(2.32), hub(2.55), 0.17, alloy, 16),
    ...sides.flatMap((s) => {
      const at = (d: number): V => [s * d * Math.sin(angle), axis + s * d * Math.cos(angle), 2.495]
      const name = s < 0 ? 'Lower' : 'Upper'
      return [
        orb('blade' + name, [0.145, 0.644, 0.05], blue, at(0.693), [0, 0, -angle]),
        orb('tip' + name, [0.089, 0.132, 0.044], ivory, at(1.242), [0, 0, -angle]),
      ]
    }),
    lathe(
      'spinner',
      [
        [0, 0],
        [0.286, 0],
        [0.286, 0.1],
        [0.227, 0.24],
        [0.133, 0.335],
        [0, 0.37],
      ],
      orange,
      hub(2.495),
      forward,
      20,
    ),
  ]
}

const slate = '#576D76'

function hull(side: Side): Piece[] {
  const suffix = side < 0 ? 'Left' : 'Right'
  const x = 1.12 * side
  const shoe = [
    [0, -2.32],
    [0.51, -2.24],
    [0.86, -1.55],
    [1, -0.94],
    [1, 1.3],
    [0.94, 1.67],
    [0.66, 2.08],
    [0.28, 2.45],
    [0, 2.56],
  ] as const
  return [
    lathe('float' + suffix, shoe, blue, [x, 0.3, 0], forward, 16, [0.376, 1, 0.3]),
    lathe('deck' + suffix, shoe, ivory, [x, 0.382, 0], forward, 16, [0.387, 1, 0.25]),
    box('tread' + suffix, [0.52, 0.042, 2.3], alloy, [x, 0.62, 0.065], 0.016),
    ...[-1.04, 0.98].flatMap((z, i) => [
      rod('stay' + suffix + i, [x, 0.595, z], [side * 0.44, 1.36, z * 0.75], 0.065, blue, 10),
      box('cleat' + suffix + i, [0.31, 0.12, 0.23], orange, [x, 0.64, z], 0.027),
    ]),
    rod('diagonal' + suffix, [x, 0.62, -1.04], [side * 0.44, 1.36, 0.73], 0.036, alloy, 8),
  ]
}

function flank(side: Side, span: number): Piece[] {
  const suffix = side < 0 ? 'Left' : 'Right'
  const end = (span * side) / 2
  const hardpoint = span * side * 0.32
  const onWing = (inset: number): V => [end - side * inset, 2.83, 0.3]
  const flankX = (dist: number) => side * dist
  return [
    box('wing' + suffix, [span / 2, 0.23, 1.8], gold, [end / 2, 2.83, 0.3], 0.095),
    box('wingTip' + suffix, [0.32, 0.248, 1.81], orange, onWing(0.16), 0.085),
    box('stripe' + suffix, [0.25, 0.242, 1.808], blue, onWing(0.64), 0.078),
    box('flash' + suffix, [0.115, 0.24, 1.805], ivory, onWing(0.88), 0.044),
    box(
      'aileron' + suffix,
      [span * 0.222, 0.038, 0.025],
      blue,
      [side * span * 0.29, 2.931, -0.29],
      0.008,
    ),
    rod('strut' + suffix, [side * 0.52, 1.45, 0.72], [hardpoint, 2.79, 0.9], 0.072, blue, 10),
    rod('rearStrut' + suffix, [side * 0.52, 1.45, 0.72], [hardpoint, 2.79, -0.3], 0.052, alloy, 10),
    box('tailTip' + suffix, [0.28, 0.149, 1.009], orange, [side * 1.55, 1.75, -3.49], 0.06),
    box('rearWindow' + suffix, [0.085, 0.496, 0.657], glass, [flankX(0.665), 2.4, -0.419], 0.037),
    box('sideWindow' + suffix, [0.085, 0.496, 0.821], glass, [flankX(0.665), 2.4, 0.423], 0.037),
    rod(
      'pillar' + suffix,
      [flankX(0.605), 2.073, 1.276],
      [flankX(0.605), 2.756, 0.887],
      0.057,
      gold,
      10,
    ),
    box('livery' + suffix, [0.055, 0.159, 2.23], blue, [flankX(0.732), axis, 0.315], 0.013),
    box('tailBand' + suffix, [0.064, 0.14, 2.965], blue, [flankX(0.449), axis, -2.221], 0.016, [
      0,
      side * 0.193,
      0,
    ]),
    rod(
      'badge' + suffix,
      [flankX(0.091), 2.486, -3.661],
      [flankX(0.123), 2.486, -3.661],
      0.237,
      blue,
      16,
    ),
    rod(
      'roundel' + suffix,
      [flankX(0.12), 2.486, -3.661],
      [flankX(0.14), 2.486, -3.661],
      0.155,
      ivory,
      16,
    ),
    rod(
      'roundelCore' + suffix,
      [flankX(0.136), 2.486, -3.661],
      [flankX(0.148), 2.486, -3.661],
      0.084,
      orange,
      16,
    ),
  ]
}

/** Wing span in metres. The two lift struts follow fixed fractions of each wing's span. */
export function seaplane(span = 10): Piece[] {
  if (!Number.isFinite(span) || span < 8 || span > 13) throw new RangeError('Wing span must be 8–13 m')
  return [...airframe(), ...engine(), ...sides.flatMap((s) => [...hull(s), ...flank(s, span)])]
}
