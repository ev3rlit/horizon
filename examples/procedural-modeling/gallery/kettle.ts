import { z } from 'zod'
import { lathe, orb, pipe, rod, type Piece, type V } from './kit.js'

const widthMetres = z.number().min(0.18).max(0.3)
const enamel = '#087F82'
const dark = '#18363E'
const brass = '#E7A753'
const cream = '#FFE5A4'
const walnut = '#884124'
const origin: V = [0, 0, 0]

function bail(radius: number): Piece[] {
  const span = 0.1
  const height = 0.125
  // Both ends of the bail and the wood sleeve follow the same ellipse.
  const point = (t: number): V => [-span * Math.cos(t), height + 0.14 * Math.sin(t), 0]
  const arc = (a: number, b: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => point(a + ((b - a) * i) / n))
  // Stretch a single local bail and its fittings together. Width edits reuse all pipe meshes.
  const stretch = (0.82 * radius) / span
  function sleeve(id: string, points: V[], gauge: number, color: string): Piece {
    const shape = pipe(id, points, gauge, color)
    const [x, y, z] = shape.position
    return { ...shape, position: [x * stretch, y, z], scale: [stretch, 1, 1] }
  }
  const parts = [
    sleeve('handle', arc(0, Math.PI, 32), 0.0055, dark),
    sleeve('woodGrip', arc(Math.PI * 0.3, Math.PI * 0.7, 16), 0.0115, walnut),
  ]
  for (const [side, sign] of [
    ['Left', -1],
    ['Right', 1],
  ] as const) {
    const x = sign * span * stretch
    const t = Math.PI * (sign < 0 ? 0.3 : 0.7)
    parts.push(
      orb('hinge' + side, [0.014, 0.017, 0.012], brass, [x, height, 0]),
      rod('axle' + side, [x, height, -0.014], [x, height, 0.014], 0.009, dark),
      rod('rivet' + side, [x, height, 0.013], [x, height, 0.016], 0.005, cream, 8),
      sleeve('ferrule' + side, arc(t - 0.034, t + 0.034, 3), 0.012, brass),
    )
  }
  return parts
}

function pour(radius: number): Piece[] {
  const root: V = [0.88 * radius, 0.069, 0]
  const angle = 0.69
  const rotation: V = [0, 0, -angle]
  const along = (t: number): V => [root[0] + Math.sin(angle) * t, root[1] + Math.cos(angle) * t, 0]
  return [
    lathe(
      'spout',
      [
        [0, -0.027],
        [0.023, -0.027],
        [0.034, 0],
        [0.028, 0.026],
        [0.021, 0.052],
        [0.014, 0.098],
        [0.014, 0.115],
        [0, 0.115],
      ],
      enamel,
      root,
      rotation,
      24,
    ),
    // Recessed dark face in the neck. The rolled lip leaves the mouth open.
    lathe(
      'spoutRim',
      [
        [0, 0],
        [0.0146, 0],
        [0.015, 0.011],
        [0.018, 0.017],
        [0.018, 0.02],
        [0.016, 0.022],
        [0.012, 0.022],
        [0.01, 0.004],
        [0, 0.004],
      ],
      brass,
      along(0.113),
      rotation,
      24,
    ),
    rod('mouth', along(0.1165), along(0.1175), 0.0101, dark, 24),
    rod('spoutBand', along(0.045), along(0.051), 0.0235, brass, 24),
  ]
}

/** Enamel kettle. Width controls the belly diameter in metres; the bail tracks the shoulder. */
export function kettle(width = 0.22): Piece[] {
  const r = widthMetres.parse(width) / 2
  const shell = (id: string, profile: readonly (readonly [number, number])[], color: string) =>
    lathe(id, profile, color, origin, undefined, 48, [r, 1, r])
  return [
    shell(
      'foot',
      [
        [0, 0],
        [0.74, 0],
        [0.82, 0.004],
        [0.83, 0.011],
        [0, 0.011],
      ],
      dark,
    ),
    shell(
      'body',
      [
        [0, 0.007],
        [0.8, 0.007],
        [0.91, 0.015],
        [0.977, 0.032],
        [1, 0.051],
        [1, 0.075],
        [0.979, 0.093],
        [0.915, 0.111],
        [0.82, 0.125],
        [0.68, 0.137],
        [0.53, 0.143],
        [0, 0.143],
      ],
      enamel,
    ),
    shell(
      'baseTrim',
      [
        [0, 0.015],
        [0.921, 0.015],
        [0.937, 0.019],
        [0, 0.019],
      ],
      brass,
    ),
    shell(
      'pinstripe',
      [
        [0, 0.024],
        [0.954, 0.024],
        [0.962, 0.026],
        [0, 0.026],
      ],
      cream,
    ),
    shell(
      'collar',
      [
        [0, 0.14],
        [0.565, 0.14],
        [0.565, 0.148],
        [0, 0.148],
      ],
      dark,
    ),
    shell(
      'lidRim',
      [
        [0, 0.146],
        [0.578, 0.146],
        [0.594, 0.148],
        [0.58, 0.151],
        [0, 0.151],
      ],
      brass,
    ),
    shell(
      'lid',
      [
        [0, 0.15],
        [0.554, 0.15],
        [0.47, 0.156],
        [0.275, 0.162],
        [0, 0.164],
      ],
      enamel,
    ),
    rod('knobSeat', [0, 0.16, 0], [0, 0.169, 0], 0.015, brass, 24),
    lathe(
      'knob',
      [
        [0, 0],
        [0.013, 0],
        [0.012, 0.005],
        [0.019, 0.013],
        [0.019, 0.019],
        [0.015, 0.022],
        [0, 0.022],
      ],
      walnut,
      [0, 0.168, 0],
      undefined,
      24,
    ),
    rod('knobPin', [0, 0.189, 0], [0, 0.191, 0], 0.0048, brass),
    ...bail(r),
    ...pour(r),
    rod('badgeFrame', [0, 0.066, r - 0.003], [0, 0.066, r + 0.001], 0.018, brass, 24),
    rod('badgeInset', [0, 0.066, r], [0, 0.066, r + 0.002], 0.014, dark, 24),
    ...Array.from({ length: 4 }, (_, i) => {
      const a = (Math.PI * i) / 4
      return orb(
        'compass' + i,
        [0.0017, i % 2 ? 0.008 : 0.012, 0.0012],
        cream,
        [0, 0.066, r + 0.002],
        [0, 0, a],
      )
    }),
  ]
}
