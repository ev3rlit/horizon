import { z } from 'zod'
import { radialSites } from '../../../packages/engine/src/modeling/index.js'
import { add, scale, sub } from '../../../packages/reference/src/math.js'
import { bead, box, lathe, rod, type Piece, type V } from './kit.js'

const bark = '#743d2a',
  sun = '#8f5130'
const branchCount = z.number().int().min(2).max(8)

function wood(id: string, start: V, end: V, radius: number, tint = bark): Piece {
  const axis = rod(id, start, end, radius, tint)
  return lathe(
    id,
    [
      [0, -0.06],
      [0.92, -0.06],
      [1, 0.06],
      [0.78, 0.85],
      [0.63, 1.04],
      [0, 1.04],
    ],
    tint,
    start,
    axis.rotation,
    9,
    axis.scale,
  )
}

function clearing(): Piece[] {
  const pieces: Piece[] = [
    lathe(
      'soil',
      [
        [0, 0],
        [0.95, 0],
        [1.08, 0.064],
        [1.14, 0.164],
        [0, 0.164],
      ],
      '#925735',
      [0, 0, 0],
      undefined,
      19,
    ),
    lathe(
      'moss',
      [
        [0, 0.13],
        [1.095, 0.13],
        [1.155, 0.17],
        [1.06, 0.233],
        [0, 0.233],
      ],
      '#94a546',
      [0, 0, 0],
      undefined,
      19,
    ),
  ]
  const stones = ['#d6bf94', '#9a8261', '#af9472']
  for (const [i, site] of radialSites(
    Array.from({ length: 13 }, (_, i) => 'stone' + i),
    0.918,
    0.232,
  ).entries()) {
    const r = 0.06 + ((i * 7) % 9) * 0.014
    pieces.push(
      bead(site.id, [r, 0.7 * r, 0.9 * r], stones[i % 3], site.position, [0.14 * i, 0.8 * i, 0.18]),
    )
  }
  for (const [i, site] of radialSites(
    ['east', 'south', 'west', 'north', 'rear'],
    0.62,
    0.24,
  ).entries()) {
    pieces.push(wood('root' + i, [0, 0.46, 0], site.position, 0.13))
    const [x, , z] = site.position
    for (const j of [-1, 0, 1])
      pieces.push(
        bead(
          'fern' + i + 'Blade' + (j + 1),
          [0.056, 0.145, 0.033],
          j === 0 ? '#658334' : '#adc64b',
          [x + 0.09 * j, 0.334, z + 0.16],
          [0.17, 0, -j * 0.77],
        ),
      )
  }
  for (const [i, x] of [-0.29, -0.12].entries()) {
    const r = 0.128 - i * 0.044,
      z = 0.805 + i * 0.049
    pieces.push(
      rod('stem' + i, [x, 0.23, z], [x, 0.24 + r, z], r * 0.34, '#ffe0aa', 9),
      lathe(
        'cap' + i,
        [
          [0, 0],
          [1, 0],
          [1, 0.15],
          [0.73, 0.62],
          [0.3, 0.88],
          [0, 0.92],
        ],
        '#cb4022',
        [x, 0.23 + r, z],
        undefined,
        12,
        [r, r, r],
      ),
    )
    for (const {
      id,
      position: [dx, , dz],
    } of radialSites(['spotA', 'spotB', 'spotC', 'spotD'], r * 0.53))
      pieces.push(
        bead(id + i, [0.13 * r, 0.09 * r, 0.13 * r], '#ffdfaa', [x + dx, 0.23 + 1.76 * r, z + dz]),
      )
  }
  return pieces
}

function birdhouse(): Piece[] {
  const roof = '#23605b'
  const face: V = [Math.PI / 2, 0, 0]
  return [
    box('nest', [0.37, 0.4, 0.29], '#e29b51', [0.064, 1.18, 0.316], 0.019),
    box('gable', [0.255, 0.255, 0.28], '#e29b51', [0.064, 1.364, 0.316], 0, [0, 0, Math.PI / 4]),
    ...[-1, 1].map((d, i) =>
      box('roof' + i, [0.36, 0.056, 0.44], roof, [0.064 + d * 0.121, 1.46, 0.329], 0.007, [
        0,
        0,
        (-d * Math.PI) / 4,
      ]),
    ),
    box('ledge', [0.41, 0.035, 0.34], roof, [0.064, 0.98, 0.336], 0.006),
    lathe(
      'entry',
      [
        [0, 0],
        [0.088, 0],
        [0.088, 0.03],
        [0.069, 0.03],
        [0.069, 0.01],
        [0, 0.01],
      ],
      '#ad5126',
      [0.064, 1.24, 0.458],
      face,
      16,
    ),
    rod('opening', [0.064, 1.24, 0.465], [0.064, 1.24, 0.47], 0.069, '#2b1917', 16),
    rod('perch', [0.064, 1.084, 0.435], [0.064, 1.084, 0.625], 0.021, sun, 8),
  ]
}

// Layer deciduous clusters around a shared centre with small folded leaf pairs.
const shades = [
  ['#c64b17', '#ec6b17', '#ffae28'],
  ['#da7615', '#f5a31c', '#ffd04a'],
  ['#ab331a', '#da481b', '#fa7422'],
] as const
function crown(id: string, at: V, r: number, index: number): Piece[] {
  const [low, mid, light] = shades[index % 3]
  const parts = [bead(id + 'Core', [r * 0.9, r * 0.78, r * 0.92], low, at, [0.19, index, 0.12])]
  for (let j = 0; j < 5; j++) {
    const phase = (2 * Math.PI * j) / 5 + index * 0.82
    const d: V = [Math.cos(phase), 0, Math.sin(phase)]
    const h = (j * 3 + index) % 5
    const pos = add(add(at, scale(d, 0.59 * r)), [0, (h * 0.104 - 0.24) * r, 0])
    parts.push(
      bead(id + 'Lobe' + j, [r * 0.56, r * (0.48 + h * 0.041), r * 0.62], h < 1 ? low : mid, pos, [
        0.29 * j,
        phase,
        -0.21,
      ]),
    )
    for (const k of [0, 1]) {
      const fleck = add(add(pos, scale(d, r * 0.38)), [0, r * (0.27 + h * 0.014), 0])
      const tilt = k === 0 ? 0.39 : -0.39
      const to = add(
        fleck,
        scale([Math.cos(phase + tilt), k ? 0.47 : 0.82, Math.sin(phase + tilt)], 0.34 * r),
      )
      const axis = rod(id + 'Leaf' + j + 'Side' + k, fleck, to, 0.092 * r, light)
      parts.push(
        lathe(
          axis.id,
          [
            [0, 0],
            [0.73, 0.26],
            [1, 0.6],
            [0, 1],
          ],
          light,
          fleck,
          axis.rotation,
          6,
          axis.scale,
        ),
      )
    }
  }
  parts.push(
    bead(id + 'Top', [0.69 * r, 0.55 * r, 0.73 * r], light, add(at, [0, 0.48 * r, 0]), [
      0.01,
      index,
      0.22,
    ]),
  )
  return parts
}

// Allocate all eight directions once. A new branch never rotates the older ones.
const sites = radialSites(
  Array.from({ length: 8 }, (_, i) => 'site' + i),
  1,
)
const order = [4, 0, 6, 2, 3, 7, 5, 1] as const
const fork: V = [0.07, 1.39, 0.033]
const shoulder: V = [-0.137, 2.38, 0.029]
function bough(slot: number, i: number) {
  const id = 'branch' + i
  const heading = sites[slot].position
  const origin = add(fork, scale(sub(shoulder, fork), 0.05 + i * 0.075))
  const reach = [1.38, 1.35, 1.12, 1.02, 1.53, 1.37, 1.16, 1.44][i]
  const y = [2.39, 2.67, 2.98, 3.13, 2.78, 3.16, 3.35, 2.54][i]
  const end = add(scale(heading, reach), [0, y, 0])
  const elbow = add(add(origin, scale(heading, reach * 0.59)), [0, (y - origin[1]) * 0.32, 0])
  const forkEnd = add(end, [-heading[2] * 0.31, -0.15, heading[0] * 0.31])
  return [
    wood(id + 'Base', origin, elbow, 0.115),
    wood(id + 'Tip', elbow, end, 0.086, sun),
    wood(id + 'Twig', elbow, forkEnd, 0.055),
    ...crown(id, end, i < 4 ? 0.77 : 0.68, i),
  ]
}

export function tree(branches = 4): Piece[] {
  const count = branchCount.parse(branches)
  const top: V = [0, 3.59, 0]
  return [
    ...clearing(),
    ...birdhouse(),
    wood('trunk', [0, 0.194, 0], fork, 0.266),
    wood('leader', fork, shoulder, 0.183),
    wood('stem', shoulder, top, 0.132, sun),
    ...crown('canopy', top, 1, 1),
    ...order.slice(0, count).flatMap(bough),
  ]
}
