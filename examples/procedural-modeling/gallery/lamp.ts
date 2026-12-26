import { box, lathe, orb, pipe, rod, type Piece, type V } from './kit.js'

const enamel = '#dc4731'
const frame = '#2b3540'
const brass = '#d7a24b'
const steel = '#afbac3'
const towardsFront: V = [Math.PI / 2, 0, 0]

/** The axis of each hinge passes through both rails in the XY plane. */
function hinge(name: string, [x, y, z]: V): Piece[] {
  return [
    lathe(
      name,
      [
        [0, -0.101],
        [0.143, -0.101],
        [0.16, -0.084],
        [0.16, 0.084],
        [0.143, 0.101],
        [0, 0.101],
      ],
      frame,
      [x, y, z],
      towardsFront,
      24,
    ),
    ...[-1, 1].flatMap((s) => {
      const side = s > 0 ? 'Front' : 'Back'
      return [
        rod(name + side + 'Washer', [x, y, z + s * 0.1], [x, y, z + s * 0.124], 0.112, brass, 24),
        rod(name + side + 'Bolt', [x, y, z + s * 0.121], [x, y, z + s * 0.166], 0.064, frame, 6),
      ]
    }),
  ]
}

function arm(name: string, [x, y]: V, length: number, angle: number): Piece[] {
  const turn: V = [0, 0, angle]
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const at = (d: number, offset = 0, z = 0): V => [x - s * d + c * offset, y + c * d + s * offset, z]
  const a = 0.315,
    b = length - 0.315,
    depth = 0.093,
    radius = 0.052
  const turns = 9
  // A rigid link turns as one unit. Keep its rail length and spring path independent of the pose.
  const coil = Array.from({ length: turns * 8 + 1 }, (_, i): V => {
    const theta = (i * Math.PI) / 4
    return [radius * Math.cos(theta), a + ((b - a) * i) / (turns * 8), depth + radius * Math.sin(theta)]
  })
  return [
    ...[-1, 1].map((s) =>
      box(
        name + (s > 0 ? 'A' : 'B'),
        [0.073, length, 0.103],
        enamel,
        at(length / 2, 0.093 * s),
        0.013,
        turn,
      ),
    ),
    ...[a, b].flatMap((d, i) => [
      box(name + 'Brace' + i, [0.245, 0.068, 0.09], frame, at(d), 0.009, turn),
      rod(name + 'Post' + i, at(d, radius, 0.037), at(d, radius, 0.121), 0.026, brass, 12),
    ]),
    { ...pipe(name + 'Spring', coil, 0.014, steel, 8), position: at(a, radius, depth), rotation: turn },
  ]
}

function head(wrist: V): Piece[] {
  const tilt: V = [-0.54, 0, -2.48]
  const [pitch, , roll] = tilt
  const axis = (d: number): V => [
    wrist[0] - Math.sin(roll) * d,
    wrist[1] + Math.cos(pitch) * Math.cos(roll) * d,
    wrist[2] + Math.sin(pitch) * Math.cos(roll) * d,
  ]
  return [
    rod('thread', axis(-0.205), axis(0.338), 0.115, frame, 24),
    rod('cap', axis(-0.252), axis(-0.195), 0.083, brass),
    rod('neck', axis(0.197), axis(0.317), 0.175, brass, 24),
    // Return along the inner wall to keep the open shade's sheet metal manifold.
    lathe(
      'shade',
      [
        [0, 0.284],
        [0.201, 0.284],
        [0.235, 0.321],
        [0.26, 0.469],
        [0.35, 0.61],
        [0.608, 0.905],
        [0.639, 0.946],
        [0.639, 0.989],
        [0.621, 1.01],
        [0.585, 1.01],
        [0.578, 0.96],
        [0.304, 0.64],
        [0.22, 0.49],
        [0.178, 0.37],
        [0, 0.37],
      ],
      enamel,
      wrist,
      tilt,
      36,
    ),
    lathe(
      'reflector',
      [
        [0, 0.366],
        [0.18, 0.366],
        [0.224, 0.49],
        [0.308, 0.638],
        [0.58, 0.956],
        [0.586, 1.003],
        [0.556, 1.003],
        [0.546, 0.967],
        [0.273, 0.656],
        [0.18, 0.5],
        [0, 0.488],
      ],
      '#fff1ca',
      wrist,
      tilt,
      36,
    ),
    rod('socket', axis(0.46), axis(0.68), 0.113, frame),
    rod('bulbCollar', axis(0.646), axis(0.733), 0.127, brass),
    orb('bulb', [0.198, 0.238, 0.198], '#ffe39a', axis(0.884), tilt),
  ]
}

/** Angle of the lower link from vertical in radians. Its length stays fixed as the head moves. */
export function lamp(angle = 0.62): Piece[] {
  if (!Number.isFinite(angle) || angle < 0.22 || angle > 0.82)
    throw RangeError('Lower arm angle must be in [0.22, 0.82] rad')
  const pivot: V = [0.6, 0.35, 0]
  const lower = 1.6,
    dx = 1.62,
    dy = 0.56
  const elbow: V = [pivot[0] - lower * Math.sin(angle), pivot[1] + lower * Math.cos(angle), 0]
  const wrist: V = [elbow[0] + dx, elbow[1] + dy, 0]
  return [
    lathe(
      'base',
      [
        [0, 0],
        [0.763, 0],
        [0.779, 0.027],
        [0.779, 0.056],
        [0, 0.056],
      ],
      frame,
      [0.6, 0, 0],
      undefined,
      40,
    ),
    lathe(
      'baseShell',
      [
        [0, 0.051],
        [0.782, 0.051],
        [0.793, 0.078],
        [0.769, 0.123],
        [0.679, 0.162],
        [0.498, 0.197],
        [0.195, 0.216],
        [0, 0.216],
      ],
      enamel,
      [0.6, 0, 0],
      undefined,
      40,
    ),
    rod('baseCollar', [0.6, 0.204, 0], [0.6, 0.265, 0], 0.213, brass, 24),
    rod('baseStem', [0.6, 0.262, 0], [0.6, 0.367, 0], 0.121, frame),
    rod('switchBezel', [0.938, 0.154, 0.309], [0.938, 0.219, 0.309], 0.105, frame, 24),
    rod('switchButton', [0.938, 0.215, 0.309], [0.938, 0.254, 0.309], 0.064, '#f2dcc4', 16),
    ...hinge('pivot', pivot),
    ...arm('lower', pivot, lower, angle),
    ...hinge('elbow', elbow),
    ...arm('upper', elbow, Math.hypot(dx, dy), Math.atan2(-dx, dy)),
    ...hinge('wrist', wrist),
    ...head(wrist),
    pipe(
      'cord',
      [
        [-0.084, 0.081, -0.273],
        [-0.28, 0.05, -0.347],
        [-0.486, 0.032, -0.377],
        [-0.652, 0.032, -0.331],
        [-0.769, 0.032, -0.21],
        [-0.804, 0.032, -0.04],
        [-0.767, 0.032, 0.123],
        [-0.634, 0.041, 0.266],
        [-0.528, 0.073, 0.366],
        [-0.486, 0.092, 0.474],
      ],
      0.029,
      frame,
      10,
    ),
    box('plug', [0.223, 0.184, 0.236], frame, [-0.486, 0.092, 0.572], 0.044),
    ...[-1, 1].map((s, i) =>
      rod(
        'pin' + i,
        [-0.486 + s * 0.056, 0.092, 0.671],
        [-0.486 + s * 0.056, 0.092, 0.807],
        0.017,
        brass,
        10,
      ),
    ),
  ]
}
