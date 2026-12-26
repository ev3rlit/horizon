import { z } from 'zod'
import { box, lathe, orb, pipe, rod, type Piece, type V } from './kit.js'

const clay = '#C95734'
const ivory = '#FFE4AB'
const leaf = '#307E59'
const sage = '#70AF5E'
const sunflower = '#FFBC29'
const turn = 2 * Math.PI

function planter(): Piece[] {
  const pot = lathe(
    'pot',
    [
      [0, 0],
      [0.064, 0],
      [0.07, 0.005],
      [0.07, 0.014],
      [0.076, 0.019],
      [0.096, 0.104],
      [0.096, 0.134],
      [0.089, 0.134],
      [0.089, 0.117],
      [0, 0.117],
    ],
    clay,
    [0, 0, 0],
  )
  const rim = lathe(
    'rim',
    [
      [0, 0],
      [0.1, 0],
      [0.106, 0.005],
      [0.106, 0.024],
      [0.102, 0.028],
      [0.091, 0.028],
      [0.089, 0.025],
      [0.089, 0.006],
      [0, 0.006],
    ],
    '#E57847',
    [0, 0.113, 0],
  )
  const stripe = lathe(
    'stripe',
    [
      [0, 0],
      [0.092, 0],
      [0.098, 0.024],
      [0, 0.024],
    ],
    '#244459',
    [0, 0.088, 0],
  )
  const tiles = Array.from({ length: 16 }, (_, i) => {
    const a = (i * turn) / 16
    return box(
      'tile' + i,
      [0.012, 0.012, 0.003],
      i % 2 ? ivory : '#F29D4A',
      [0.095 * Math.sin(a), 0.1, 0.095 * Math.cos(a)],
      0.0006,
      [0, a, Math.PI / 4],
    )
  })
  const soil = rod('soil', [0, 0.119, 0], [0, 0.134, 0], 0.09, '#5B3227', 32)
  const pebbles = Array.from({ length: 9 }, (_, i) => {
    const a = (i * turn) / 9
    const r = i % 2 ? 0.069 : 0.076
    return orb(
      'pebble' + i,
      [0.01, 0.005, 0.007],
      ['#D8AC7B', '#CD744C', '#966053'][i % 3],
      [r * Math.sin(a), 0.135, r * Math.cos(a)],
      [0, -2 * a, 0],
    )
  })
  return [pot, stripe, rim, ...tiles, soil, ...pebbles]
}

function blossom(id: string, [x, y, z]: V, r: number, petals: number): Piece[] {
  return [
    ...Array.from({ length: petals }, (_, i) => {
      const a = (turn * (i + 0.5)) / petals
      return orb(
        id + 'Petal' + i,
        [r * 0.45, r * 1.14, r * 0.56],
        i % 2 ? '#FE7392' : '#DA345D',
        [x + r * 0.86 * Math.cos(a), y + r * 0.36, z + r * 0.86 * Math.sin(a)],
        [0, -a, -1.02],
      )
    }),
    orb(id + 'Center', [r * 0.76, r * 0.87, r * 0.76], sunflower, [x, y + r * 0.19, z]),
  ]
}

function column(): Piece[] {
  const pieces = [
    lathe(
      'trunk',
      [
        [0, 0.122],
        [0.039, 0.122],
        [0.046, 0.15],
        [0.046, 0.361],
        [0.043, 0.38],
        [0.031, 0.396],
        [0.017, 0.404],
        [0, 0.406],
      ],
      leaf,
      [0, 0, 0],
      undefined,
      24,
    ),
    ...blossom('crown', [0, 0.405, 0], 0.026, 8),
  ]
  const mid = 0.27
  for (let i = 0; i < 8; i++) {
    const a = (turn * i) / 8
    const at = (r: number, y: number): V => [r * Math.sin(a), y, r * Math.cos(a)]
    pieces.push(orb('rib' + i, [0.014, 0.13, 0.014], i % 2 ? '#549D57' : sage, at(0.041, mid)))
    for (let j = 0; j < 3; j++) {
      const h = (j - 1) * 0.061 + (i % 2 ? 0.013 : -0.013)
      const surface = 0.041 + 0.014 * Math.sqrt(1 - (h / 0.13) ** 2)
      pieces.push(
        rod(
          'areole' + i + 'Row' + j,
          at(surface - 0.004, mid + h),
          at(surface + 0.001, mid + h),
          0.0037,
          ivory,
          8,
        ),
      )
    }
  }
  return pieces
}

// Stable growth sites: increasing the count never redistributes existing arms.
const sites = [
  { x: -0.129, z: 0.014, base: 0.24, tip: 0.344, r: 0.03 },
  { x: 0.132, z: -0.025, base: 0.205, tip: 0.282, r: 0.033 },
  { x: 0.019, z: 0.124, base: 0.192, tip: 0.261, r: 0.023 },
  { x: 0.04, z: -0.124, base: 0.29, tip: 0.37, r: 0.024 },
]
const branchCount = z.int().min(0).max(sites.length)

function arm({ x, z, base, tip, r }: (typeof sites)[number], i: number): Piece[] {
  const reach = Math.hypot(x, z)
  const bend = r * 1.65
  const curve = Array.from({ length: 8 }, (_, j): V => {
    const a = (j * Math.PI) / 14
    const f = (reach - bend + bend * Math.sin(a)) / reach
    return [x * f, base + bend * (1 - Math.cos(a)), z * f]
  })
  const id = 'branch' + i
  const green = i % 2 ? '#48A466' : '#429963'
  const path: V[] = [[0, base, 0], ...curve, [x, tip, z]]
  return [
    pipe(id, path, r, green, 16),
    orb(id + 'Tip', [r, r, r], green, [x, tip, z]),
    ...blossom(id + 'Flower', [x, tip + r, z], r * 0.56, 6),
  ]
}

/** Add arms in growth order without replacing the pot, original column or earlier blossoms. */
export function cactus(branches = 2): Piece[] {
  return [...planter(), ...column(), ...sites.slice(0, branchCount.parse(branches)).flatMap(arm)]
}
