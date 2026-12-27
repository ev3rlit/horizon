import { z } from 'zod'
import { bead, box, lathe, rod, type Piece, type V } from './kit.js'
import { kettle } from './kettle.js'

const roomWidth = z.number().min(4).max(6)
const oak = '#955739'
const walnut = '#502F28'
const honey = '#D38C50'
const teal = '#226564'
const linen = '#FFE8B8'
const ochre = '#EFA636'
const tile = '#C85330'
const brass = '#DBA54C'
const turn = 2 * Math.PI
const deck = 0.14
const pile = deck + 0.026

// Plain cuts share a unit block per finish, including when the walls move.
function board(id: string, size: V, color: string, position: V, rotation?: V): Piece {
  return { ...box(id, [1, 1, 1], color, position, 0, rotation), scale: size }
}

function shell(w: number): Piece[] {
  const left = -w / 2,
    depth = 3.6
  const x = w * 0.18,
    span = w * 0.44
  const start = x - span / 2,
    end = x + span / 2
  const jamb = (id: string, a: number, b: number) =>
    board(id, [b - a, 2.72, 0.12], '#F5D7A0', [(a + b) / 2, 1.5, -1.74])
  const pieces = [
    board('floor', [w, 0.105, depth], walnut, [0, 0.0525, 0]),
    board('sideWall', [0.12, 2.72, depth], '#438880', [left + 0.06, 1.5, 0]),
    jamb('backLeft', left + 0.12, start),
    jamb('backRight', end, w / 2),
    board('windowApron', [span, 0.78, 0.12], '#F5D7A0', [x, 0.53, -1.74]),
    board('windowHeader', [span, 0.36, 0.12], '#F5D7A0', [x, 2.68, -1.74]),
    board('backCap', [w, 0.065, 0.16], oak, [0, 2.8925, -1.72]),
    board('sideCap', [0.16, 0.065, 3.44], oak, [left + 0.08, 2.8925, 0.08]),
    board('backSkirt', [w - 0.12, 0.15, 0.05], oak, [0.06, deck + 0.075, -1.655]),
    board('sideSkirt', [0.05, 0.15, 3.43], oak, [left + 0.145, deck + 0.075, 0.085]),
    board('windowSill', [span + 0.3, 0.075, 0.33], oak, [x, 0.92, -1.635]),
    board('windowTrim', [span + 0.16, 0.11, 0.16], oak, [x, 2.5, -1.68]),
    board('windowGlass', [span, 1.58, 0.035], '#96D8E3', [x, 1.71, -1.76]),
    board('crossbar', [span, 0.05, 0.08], linen, [x, 1.87, -1.699]),
    rod('curtainRail', [start - 0.23, 2.626, -1.535], [end + 0.23, 2.626, -1.535], 0.023, walnut),
  ]
  for (let i = 0; i < 14; i++) {
    const d = depth / 14
    pieces.push(
      board('board' + i, [w, 0.035, d - 0.007], ['#BC7649', '#D49359', '#CF8855', '#C17D54'][i % 4], [
        0,
        0.1225,
        (i - 6.5) * d,
      ]),
    )
  }
  for (let i = 0; i < 4; i++) {
    const edge = i === 0 || i === 3
    pieces.push(
      board('mullion' + i, [edge ? 0.09 : 0.055, 1.53, 0.1], edge ? oak : linen, [
        start + (i * span) / 3,
        1.71,
        -1.685,
      ]),
    )
  }
  for (const [i, at] of [start, end].entries()) {
    const sign = i === 0 ? -1 : 1
    const support = at + 0.15 * sign
    pieces.push(
      bead('finial' + i, [0.05, 0.05, 0.05], brass, [at + 0.23 * sign, 2.626, -1.535]),
      rod('bracket' + i, [support, 2.626, -1.68], [support, 2.626, -1.535], 0.026, brass),
    )
    for (let j = 0; j < 3; j++) {
      const c = at + (j - 1) * 0.101
      pieces.push(
        lathe(
          'curtain' + i + 'Fold' + j,
          [
            [0, 0],
            [0.072, 0],
            [0.057, 0.56],
            [0.069, 1.61],
            [0, 1.61],
          ],
          j === 1 ? '#D58433' : ochre,
          [c, 1.012, -1.53],
          undefined,
          10,
          [1, 1, 0.76],
        ),
      )
    }
  }
  return pieces
}

function bookcase(w: number): Piece[] {
  const x = -w / 2 + 0.17
  const pieces = [
    board('caseBack', [0.05, 2.12, 1.9], walnut, [x + 0.025, deck + 1.06, 0.23]),
    board('caseTop', [0.46, 0.078, 2], honey, [x + 0.215, deck + 2.159, 0.23]),
    board('caseBase', [0.44, 0.12, 1.96], walnut, [x + 0.22, deck + 0.06, 0.23]),
  ]
  for (let i = 0; i < 3; i++)
    pieces.push(board('side' + i, [0.4, 2, 0.064], oak, [x + 0.2, deck + 1.12, 0.23 + (i - 1) * 0.918]))
  const jackets = [linen, '#397C75', '#CF5336', '#37516A', ochre, '#DB9372']
  for (let row = 0; row < 5; row++) {
    const y = deck + 0.12 + row * 0.4
    pieces.push(board('shelf' + row, [0.41, 0.045, 1.9], honey, [x + 0.205, y + 0.0225, 0.23]))
    for (let col = 0; col < 2; col++) {
      const z = 0.23 + (col - 0.5) * 0.918
      const key = 'bay' + row + 'Side' + col
      const seed = 2 * row + col
      if (seed % 4 === 1) {
        for (let i = 0; i < 3; i++)
          pieces.push(
            board(key + 'Stack' + i, [0.255, 0.084, 0.52], jackets[(i + seed) % 6], [
              x + 0.214,
              y + 0.087 + i * 0.084,
              z + (i - 1) * 0.032,
            ]),
          )
      } else {
        for (let i = 0; i < 6; i++) {
          const h = 0.225 + ((i * 3 + seed) % 5) * 0.028
          const at = z + (i - 2.5) * 0.116 + ((seed % 3) - 1) * 0.071
          pieces.push(
            board(key + 'Book' + i, [0.251, h, 0.111], jackets[(seed + i * 5) % 6], [
              x + 0.208,
              y + 0.045 + h / 2,
              at,
            ]),
          )
        }
      }
    }
  }
  return pieces
}

function clock(w: number): Piece[] {
  const x = -w * 0.24,
    y = 1.99
  const at = (z: number): V => [x, y, z]
  return [
    rod('clockRim', at(-1.68), at(-1.57), 0.411, walnut, 36),
    rod('clockFace', at(-1.58), at(-1.55), 0.37, linen, 36),
    ...Array.from({ length: 12 }, (_, i) => {
      const t = (i * Math.PI) / 6
      return board(
        'hour' + i,
        [0.021, i % 3 ? 0.055 : 0.094, 0.02],
        oak,
        [x + 0.3 * Math.sin(t), y + 0.3 * Math.cos(t), -1.545],
        [0, 0, -t],
      )
    }),
    rod('hourHand', at(-1.53), [x - 0.16, y + 0.095, -1.53], 0.022, teal),
    rod('minuteHand', at(-1.53), [x + 0.18, y + 0.18, -1.53], 0.014, teal),
    bead('pin', [0.043, 0.043, 0.038], brass, at(-1.53)),
  ]
}

function lamp(w: number): Piece[] {
  const at = (y: number): V => [-w / 2 + 0.48, deck + y, -1.21]
  return [
    rod('lampBase', at(0), at(0.063), 0.204, walnut, 28),
    rod('lampPole', at(0.063), at(1.61), 0.026, brass),
    rod('lampHem', at(1.24), at(1.267), 0.292, ochre, 28),
    lathe(
      'lampShade',
      [
        [0, 0],
        [0.29, 0],
        [0.175, 0.323],
        [0, 0.323],
      ],
      linen,
      at(1.267),
      undefined,
      28,
    ),
    bead('lampKnob', [0.047, 0.043, 0.047], brass, at(1.61)),
  ]
}

function reading(w: number): Piece[] {
  const x = -0.14 * w,
    z = -0.34,
    yaw = 0.29
  const at = (u: number, y: number, v: number): V => [
    x + Math.cos(yaw) * u + Math.sin(yaw) * v,
    pile + y,
    z - Math.sin(yaw) * u + Math.cos(yaw) * v,
  ]
  const seat = (id: string, size: V, color: string, anchor: V, bevel: number) =>
    box(id, size, color, anchor, bevel, [0, yaw, 0])
  const fabric = '#D96634'
  const pieces = [
    seat('chairFrame', [1.05, 0.13, 0.91], walnut, at(0, 0.242, -0.06), 0.036),
    seat('chairSeat', [0.856, 0.235, 0.78], '#ED893D', at(0, 0.42, 0), 0.081),
    seat('chairBack', [1.05, 0.94, 0.27], fabric, at(0, 0.71, -0.446), 0.116),
    seat('pillow', [0.535, 0.4, 0.195], linen, at(0, 0.72, -0.214), 0.094),
    seat('ottomanBase', [0.81, 0.095, 0.5], walnut, at(0, 0.208, 1.19), 0.029),
    seat('ottoman', [0.855, 0.196, 0.56], fabric, at(0, 0.35, 1.19), 0.08),
  ]
  for (const side of [-1, 1]) {
    const id = side === 1 ? 'Right' : 'Left'
    pieces.push(seat('arm' + id, [0.208, 0.46, 0.847], fabric, at(side * 0.487, 0.5, -0.037), 0.074))
    for (const [j, f] of [-1, 1].entries()) {
      pieces.push(
        rod(
          'leg' + id + j,
          at(side * 0.47, 0, -0.06 + 0.39 * f),
          at(side * 0.4, 0.2, -0.06 + 0.32 * f),
          0.045,
          oak,
          8,
        ),
        rod(
          'foot' + id + j,
          at(side * 0.35, 0, 1.19 + 0.2 * f),
          at(side * 0.31, 0.18, 1.19 + 0.165 * f),
          0.033,
          oak,
          8,
        ),
      )
    }
  }
  return pieces
}

function rug(w: number): Piece[] {
  const span = 0.68 * w
  const pieces = [
    board('rug', [span, 0.014, 2.32], teal, [0, deck + 0.007, 0.2]),
    board('border', [span - 0.14, 0.006, 2.18], linen, [0, pile - 0.009, 0.2]),
    board('weave', [span - 0.19, 0.006, 2.13], '#277975', [0, pile - 0.003, 0.2]),
  ]
  for (let i = 0; i < 8; i++) {
    pieces.push(
      board(
        'motif' + i,
        [0.088, 0.008, 0.088],
        i % 2 ? ochre : linen,
        [((i - 3.5) * (span - 0.51)) / 7, pile + 0.004, 1.131],
        [0, Math.PI / 4, 0],
      ),
    )
  }
  return pieces
}

function tea(w: number): Piece[] {
  const x = 0.16 * w + 0.15,
    z = 0.18
  const y = pile + 0.512
  const pieces = [
    lathe(
      'tableTop',
      [
        [0, 0],
        [0.426, 0],
        [0.45, 0.022],
        [0.45, 0.066],
        [0.436, 0.08],
        [0, 0.08],
      ],
      honey,
      [x, y, z],
    ),
    board('journal', [0.31, 0.056, 0.21], tile, [x - 0.04, y + 0.108, z + 0.143], [0, 0.25, 0]),
    board('novel', [0.27, 0.056, 0.191], linen, [x - 0.025, y + 0.164, z + 0.142]),
    ...kettle(0.18).map((p): Piece => {
      const [a, b, c] = p.position
      return { ...p, id: 'tea' + p.id, position: [x + a - 0.115, y + 0.08 + b, z + c - 0.133] }
    }),
    rod('cup', [x + 0.216, y + 0.08, z + 0.04], [x + 0.216, y + 0.207, z + 0.04], 0.077, linen, 20),
    rod('tea', [x + 0.216, y + 0.206, z + 0.04], [x + 0.216, y + 0.208, z + 0.04], 0.063, walnut, 20),
  ]
  for (let i = 0; i < 3; i++) {
    const a = (turn * i) / 3
    const at = (r: number, h: number): V => [x + r * Math.sin(a), h, z + r * Math.cos(a)]
    pieces.push(rod('tableLeg' + i, at(0.359, pile), at(0.236, y + 0.01), 0.034, walnut, 10))
  }
  return pieces
}

function plant(w: number): Piece[] {
  const x = w / 2 - 0.467,
    z = -1.091
  const at = (y: number): V => [x, y, z]
  const pieces = [
    lathe(
      'planter',
      [
        [0, 0],
        [0.195, 0],
        [0.255, 0.373],
        [0.269, 0.393],
        [0.269, 0.448],
        [0.253, 0.467],
        [0, 0.467],
      ],
      tile,
      at(deck),
      undefined,
      20,
    ),
    rod('soil', at(deck + 0.465), at(deck + 0.472), 0.236, walnut, 20),
  ]
  for (let i = 0; i < 8; i++) {
    const a = (i * turn) / 8
    const tilt = i % 2 ? 0.96 : 0.51
    const y = i % 2 ? 0.948 : 1.241
    const r = i % 2 ? 0.24 : 0.157
    const end: V = [x + r * Math.sin(a), y, z + r * Math.cos(a)]
    const reach = 0.16 * Math.sin(tilt)
    const mid: V = [
      end[0] + reach * Math.sin(a),
      y + 0.16 * Math.cos(tilt),
      end[2] + reach * Math.cos(a),
    ]
    pieces.push(
      rod('stem' + i, at(deck + 0.448), end, 0.015, teal, 7),
      bead('leaf' + i, [0.056, 0.277, 0.12], ['#45965B', '#167C64', '#498F54', '#84B650'][i % 4], mid, [
        0,
        a - Math.PI / 2,
        -tilt,
      ]),
    )
  }
  return pieces
}

/** Width controls the two walls and their furnishings. The fixed-size reading set stays on the rug. */
export function interior(width = 4.2): Piece[] {
  const w = roomWidth.parse(width)
  return [
    ...shell(w),
    ...bookcase(w),
    ...clock(w),
    ...lamp(w),
    ...rug(w),
    ...reading(w),
    ...tea(w),
    ...plant(w),
  ]
}
