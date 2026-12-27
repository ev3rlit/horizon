import { z } from 'zod'
import { bead, lathe, orb, type Piece, type V } from './kit.js'

const copper = '#da5821'
const ginger = '#f47728'
const umber = '#4b2926'
const ink = '#211e29'
const ivory = '#fff1cd'
const white = '#fffbea'
const curlMetres = z.number().min(0).max(0.38)

// Both colours meet at the same ring. Applying the same brush in the same local frame
// keeps that ring coincident while the base of the tail stays outside the radius.
function brushTail(curl: number): Piece[] {
  const center: V = [0, 0.62, 0]
  const delta: V = [-curl, 0, 0]
  const sculpt = { center, radius: 0.54, delta }
  const root: V = [0.067, 0.116, -0.096]
  const turn: V = [0, 0, -1.39]
  const ring = [0.094, 0.42] as const
  return [
    {
      ...lathe(
        'tail',
        [
          [0, 0],
          [0.046, 0],
          [0.075, 0.075],
          [0.091, 0.13],
          [0.107, 0.2],
          [0.117, 0.27],
          [0.118, 0.325],
          [0.109, 0.375],
          ring,
          [0, 0.42],
        ],
        copper,
        root,
        turn,
        20,
      ),
      sculpt,
    },
    {
      ...lathe(
        'tailTip',
        [[0, 0.42], ring, [0.081, 0.46], [0.065, 0.504], [0.042, 0.55], [0.022, 0.584], [0, 0.62]],
        ivory,
        root,
        turn,
        20,
      ),
      sculpt,
    },
  ]
}

function legs(side: -1 | 1): Piece[] {
  const s = side
  const id = side === 1 ? 'right' : 'left'
  return [
    orb(id + 'Haunch', [0.113, 0.143, 0.17], copper, [s * 0.126, 0.151, -0.06], [0.29, 0, -s * 0.2]),
    orb(id + 'Heel', [0.071, 0.04, 0.103], umber, [s * 0.165, 0.04, 0.03]),
    orb(id + 'Leg', [0.058, 0.14, 0.055], ginger, [s * 0.092, 0.218, 0.107], [-0.19, 0, s * 0.074]),
    orb(id + 'Sock', [0.05, 0.082, 0.047], umber, [s * 0.094, 0.108, 0.129], [-0.16, 0, s * 0.09]),
    orb(id + 'Paw', [0.063, 0.044, 0.077], umber, [s * 0.095, 0.044, 0.158]),
    ...[-1, 0, 1].map((d, i) =>
      bead(id + 'Toe' + i, [0.019, 0.019, 0.023], '#65362b', [
        s * 0.095 + d * 0.031,
        0.033,
        0.217 - Math.abs(d) * 0.012,
      ]),
    ),
  ]
}

function ear(side: -1 | 1): Piece[] {
  const id = side === 1 ? 'right' : 'left'
  const turn: V = [-0.08, 0, -side * 0.33]
  const cone = [
    [0, 0],
    [1, 0],
    [0.96, 0.038],
    [0.83, 0.078],
    [0.55, 0.145],
    [0.19, 0.215],
    [0, 0.233],
  ] as const
  return [
    lathe(id + 'Ear', cone, umber, [side * 0.149, 0.695, 0.01], turn, 16, [0.098, 1, 0.064]),
    lathe(id + 'EarRuff', cone, ginger, [side * 0.148, 0.691, 0.026], turn, 16, [0.101, 0.88, 0.06]),
    lathe(
      id + 'EarLining',
      cone,
      '#9e4735',
      [side * 0.158, 0.715, 0.069],
      turn,
      16,
      [0.066, 0.64, 0.032],
    ),
    lathe(id + 'Tuft', cone, ivory, [side * 0.16, 0.724, 0.093], turn, 12, [0.043, 0.3, 0.018]),
  ]
}

function face(side: -1 | 1): Piece[] {
  const s = side
  const id = side === 1 ? 'right' : 'left'
  return [
    ...ear(s),
    orb(id + 'Cheek', [0.144, 0.069, 0.088], ivory, [s * 0.111, 0.506, 0.154], [0, 0, s * 0.21]),
    orb(id + 'Whisker', [0.1, 0.04, 0.07], ivory, [s * 0.175, 0.53, 0.111], [0, 0, s * 0.28]),
    orb(id + 'EyeRim', [0.045, 0.055, 0.022], umber, [s * 0.112, 0.613, 0.23], [0, s * 0.42, 0]),
    orb(id + 'Eye', [0.038, 0.047, 0.022], ink, [s * 0.113, 0.611, 0.238], [0, s * 0.42, 0]),
    bead(id + 'Catchlight', [0.0125, 0.014, 0.009], white, [s * 0.111 - 0.008, 0.63, 0.258]),
    bead(id + 'Brow', [0.028, 0.012, 0.012], ivory, [s * 0.119, 0.688, 0.202], [0, s * 0.45, -s * 0.14]),
    orb(id + 'Muzzle', [0.072, 0.054, 0.082], white, [s * 0.036, 0.509, 0.242]),
    ...[0, 1, 2].map((i) =>
      bead(id + 'Spot' + i, [0.004, 0.004, 0.004], umber, [
        s * (0.059 + 0.014 * (i % 2)),
        0.515 - 0.01 * i,
        i === 1 ? 0.312 : 0.317,
      ]),
    ),
  ]
}

/** Distance in metres displaced at the tip of the seated fox's tail. */
export function fox(curl = 0.055): Piece[] {
  return [
    orb('body', [0.185, 0.255, 0.177], copper, [0, 0.284, -0.021], [0.17, 0, 0]),
    ...legs(-1),
    ...legs(1),
    orb('bib', [0.119, 0.155, 0.071], ivory, [0, 0.343, 0.129], [0.16, 0, 0]),
    orb('ruff', [0.172, 0.081, 0.135], ivory, [0, 0.413, 0.06]),
    orb('head', [0.258, 0.212, 0.216], ginger, [0, 0.596, 0.046]),
    ...face(-1),
    ...face(1),
    orb('bridge', [0.066, 0.085, 0.081], ginger, [0, 0.566, 0.221]),
    orb('nose', [0.047, 0.029, 0.035], ink, [0, 0.548, 0.306]),
    bead('noseShine', [0.013, 0.005, 0.004], '#8d7370', [-0.011, 0.56, 0.335]),
    ...brushTail(curlMetres.parse(curl)),
  ]
}
