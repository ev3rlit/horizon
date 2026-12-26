import { radialSites } from '../../../packages/engine/src/modeling/index.js'
import { box, lathe, orb, rod, type Piece, type V } from './kit.js'

const cream = '#FFF0CD'
const red = '#D84030'
const iron = '#233847'
const brass = '#E9AC49'
const slate = '#506575'

function pier(): Piece[] {
  return [
    lathe(
      'foundation',
      [
        [0, 0],
        [1.86, 0],
        [1.86, 0.17],
        [1.73, 0.26],
        [1.68, 0.42],
        [0, 0.42],
      ],
      slate,
      [0, 0, 0],
      undefined,
      16,
    ),
    lathe(
      'plinth',
      [
        [0, 0],
        [1.53, 0],
        [1.53, 0.11],
        [1.46, 0.16],
        [0, 0.16],
      ],
      iron,
      [0, 0.42, 0],
    ),
    lathe(
      'entry',
      [
        [0, 0],
        [1.46, 0],
        [1.35, 1.27],
        [0, 1.27],
      ],
      cream,
      [0, 0.58, 0],
    ),
    box('bottomStep', [1.1, 0.17, 0.59], slate, [0, 0.085, 1.94], 0.035),
    box('middleStep', [1, 0.17, 0.52], '#8398A2', [0, 0.255, 1.77], 0.035),
    box('threshold', [0.91, 0.1, 0.47], slate, [0, 0.39, 1.63], 0.024),
    box('doorFrame', [0.83, 1.29, 0.29], iron, [0, 1.085, 1.42], 0.06),
    box('door', [0.65, 1.19, 0.08], '#217580', [0, 1.035, 1.57], 0.028),
    box('dripCap', [1, 0.087, 0.47], brass, [0, 1.73, 1.46], 0.02),
    rod('porthole', [0, 1.33, 1.6], [0, 1.33, 1.658], 0.165, brass, 16),
    rod('glazing', [0, 1.33, 1.65], [0, 1.33, 1.665], 0.12, iron, 16),
    orb('handle', [0.052, 0.052, 0.055], brass, [0.22, 0.92, 1.615]),
  ]
}

// All posts and horizontal bars share the same ring of joints.
function gallery(height: number): Piece[] {
  const posts = radialSites(
    Array.from({ length: 12 }, (_, i) => 'railPost' + i),
    1.41,
    height + 0.18,
  )
  const railAt = (i: number, offset: number): V => {
    const [x, y, z] = posts[i % posts.length].position
    return [x, y + offset, z]
  }
  return posts.flatMap(({ id, position: [x, y, z] }, i) => [
    rod(id, [x, y, z], railAt(i, 0.72), 0.035, iron, 8),
    rod('handrail' + i, railAt(i, 0.68), railAt(i + 1, 0.68), 0.042, iron, 8),
    rod('guard' + i, railAt(i, 0.34), railAt(i + 1, 0.34), 0.021, iron, 8),
    ...(i % 2 === 0
      ? [rod('brace' + i, [x * 0.58, height - 0.56, z * 0.58], [x, height + 0.06, z], 0.065, slate, 8)]
      : []),
  ])
}

function lightRoom(height: number): Piece[] {
  const at = (offset: number): V => [0, height + offset, 0]
  const mullions = radialSites(
    Array.from({ length: 8 }, (_, i) => 'mullion' + i),
    0.765,
    height + 0.57,
  )
  return [
    lathe(
      'balcony',
      [
        [0, 0],
        [1.36, 0],
        [1.54, 0.08],
        [1.54, 0.2],
        [0, 0.2],
      ],
      iron,
      at(0),
      undefined,
      24,
    ),
    lathe(
      'deck',
      [
        [0, 0],
        [1.5, 0],
        [1.5, 0.055],
        [0, 0.055],
      ],
      brass,
      at(0.2),
      undefined,
      24,
    ),
    lathe(
      'sill',
      [
        [0, 0],
        [0.89, 0],
        [0.85, 0.38],
        [0.91, 0.43],
        [0.91, 0.5],
        [0, 0.5],
      ],
      iron,
      at(0.255),
      undefined,
      16,
    ),
    lathe(
      'reflector',
      [
        [0, 0],
        [0.65, 0],
        [0.49, 0.12],
        [0, 0.12],
      ],
      brass,
      at(0.755),
      undefined,
      16,
    ),
    lathe(
      'lantern',
      [
        [0, 0],
        [0.35, 0],
        [0.54, 0.26],
        [0.54, 0.67],
        [0.35, 0.89],
        [0, 0.89],
      ],
      '#FFD459',
      at(0.875),
      undefined,
      16,
    ),
    ...[0, 1, 2].map((n) =>
      lathe(
        'lens' + n,
        [
          [0, 0],
          [0.58, 0],
          [0.58, 0.06],
          [0, 0.06],
        ],
        '#FFF4A8',
        at(1.11 + n * 0.18),
        undefined,
        16,
      ),
    ),
    ...mullions.map(({ id, position: [x, y, z] }) =>
      rod(id, [x, y, z], [x, height + 1.82, z], 0.054, iron, 8),
    ),
    lathe(
      'eaves',
      [
        [0, 0],
        [0.91, 0],
        [0.92, 0.09],
        [1.09, 0.15],
        [1.09, 0.21],
        [0, 0.21],
      ],
      iron,
      at(1.75),
      undefined,
      16,
    ),
    lathe(
      'roof',
      [
        [0, 0],
        [1.12, 0],
        [1.12, 0.09],
        [0.65, 0.34],
        [0.21, 0.7],
        [0.17, 0.79],
        [0, 0.79],
      ],
      red,
      at(1.96),
      undefined,
      16,
    ),
    lathe(
      'spire',
      [
        [0, 0],
        [0.19, 0],
        [0.19, 0.09],
        [0.06, 0.16],
        [0.033, 0.49],
        [0, 0.49],
      ],
      iron,
      at(2.75),
      undefined,
      16,
    ),
    orb('finial', [0.105, 0.105, 0.105], brass, at(3.24)),
  ]
}

/** Set the balcony's elevation in metres. The masonry entrance stays on the quay. */
export function lighthouse(height = 6): Piece[] {
  if (!Number.isFinite(height) || height < 5 || height > 9)
    throw new RangeError('Lighthouse height must be 5–9 m')
  const start = 1.85
  const interval = (height - start) / 4
  const radius = (index: number) => 1.35 - 0.11 * index
  const bands = Array.from({ length: 4 }, (_, i) =>
    lathe(
      'band' + i,
      [
        [0, 0],
        [radius(i), 0],
        [radius(i + 1), interval],
        [0, interval],
      ],
      i % 2 ? cream : red,
      [0, start + i * interval, 0],
    ),
  )
  const windows = [0, 1, 2, 3].flatMap((i) => {
    const angle = i % 2 === 0 ? 1.25 : 0.03
    const y = start + (i + 0.5) * interval
    const at = (d: number): V => [
      (radius(i + 0.5) + d) * Math.sin(angle),
      y,
      (radius(i + 0.5) + d) * Math.cos(angle),
    ]
    const [x, , z] = at(0.082)
    return [
      rod('rim' + i, at(-0.11), at(0.055), 0.235, i % 2 ? iron : cream, 16),
      rod('window' + i, at(0.047), at(0.078), 0.174, '#17627A', 16),
      rod('crossbar' + i, [x, y - 0.165, z], [x, y + 0.165, z], 0.019, brass, 8),
    ]
  })
  return [...pier(), ...bands, ...windows, ...gallery(height), ...lightRoom(height)]
}
