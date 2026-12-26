import { box, lathe, orb, pipe, rod, type Piece, type V } from './kit.js'

const enamel = '#FF7630'
const cream = '#FFE9BA'
const joint = '#284155'
const rubber = '#142738'
const brass = '#FFB348'
const panel = '#387586'
const light = '#7AF7ED'
const front: V = [Math.PI / 2, 0, 0]

function arm(side: 'left' | 'right', lift: number): Piece[] {
  const sign = side === 'right' ? 1 : -1
  // Positive reach runs from the shoulder towards the fingertips, with spread across the jaw.
  const point = ([x, y, z]: V, angle: number, reach: number, spread = 0): V => [
    x + sign * (reach * Math.sin(angle) + spread * Math.cos(angle)),
    y - reach * Math.cos(angle) + spread * Math.sin(angle),
    z,
  ]
  const shoulder: V = [sign * 0.211, 0.448, 0]
  const elbow = point(shoulder, lift, 0.146)
  // A linked elbow folds the forearm as the shoulder rises, keeping the claw clear of the helmet.
  const bend = 1.45 * lift + 0.1
  const wrist = point(elbow, bend, 0.135)
  const grip = (reach: number, spread = 0) => point(wrist, bend, reach, spread)
  const rotation: V = [0, 0, sign * bend]
  const pieces = [
    rod(side + 'Axle', [sign * 0.135, 0.448, 0], shoulder, 0.035, joint),
    rod(side + 'UpperArm', shoulder, elbow, 0.025, rubber),
    rod(side + 'Sleeve', point(shoulder, lift, 0.035), point(shoulder, lift, 0.11), 0.034, cream),
    rod(side + 'Cuff', point(shoulder, lift, 0.09), point(shoulder, lift, 0.104), 0.035, enamel),
    rod(side + 'Forearm', elbow, wrist, 0.024, joint),
    lathe(
      side + 'Gauntlet',
      [
        [0, 0.028],
        [0.033, 0.028],
        [0.045, 0.04],
        [0.045, 0.08],
        [0.036, 0.111],
        [0, 0.111],
      ],
      enamel,
      elbow,
      [0, 0, Math.PI + sign * bend],
      20,
    ),
    rod(side + 'Band', point(elbow, bend, 0.051), point(elbow, bend, 0.065), 0.046, cream),
    box(side + 'Palm', [0.089, 0.035, 0.065], cream, grip(0.026), 0.008, rotation),
  ]
  for (const [name, p, radius, color] of [
    ['Shoulder', shoulder, 0.052, enamel],
    ['Elbow', elbow, 0.039, joint],
    ['Wrist', wrist, 0.029, rubber],
  ] as const) {
    const [x, y, z] = p
    pieces.push(
      orb(side + name, [radius, radius, radius], color, p),
      rod(side + name + 'Cap', [x, y, z + radius * 0.69], [x, y, z + radius], radius * 0.65, cream),
      rod(side + name + 'Bolt', [x, y, z + radius], [x, y, z + radius * 1.12], radius * 0.34, panel, 8),
    )
  }
  for (const [jaw, dir] of [
    ['Outer', 1],
    ['Inner', -1],
  ] as const) {
    pieces.push(
      box(side + jaw + 'Finger', [0.021, 0.059, 0.047], joint, grip(0.06, dir * 0.032), 0.005, rotation),
      box(side + jaw + 'Tip', [0.031, 0.025, 0.052], brass, grip(0.091, dir * 0.025), 0.004, rotation),
    )
  }
  return pieces
}

/** A survey robot. The right shoulder rotates in the front plane, in radians from vertical down. */
export function robot(lift = 0.25): Piece[] {
  if (!Number.isFinite(lift) || lift < 0 || lift > 2)
    throw RangeError('robot lift must be in [0, 2] radians')
  const pieces: Piece[] = [
    box('pack', [0.25, 0.23, 0.13], joint, [0, 0.394, -0.133], 0.028),
    box('packCover', [0.211, 0.204, 0.085], cream, [0, 0.393, -0.174], 0.021),
    box('hips', [0.25, 0.077, 0.188], joint, [0, 0.254, 0], 0.024),
    box('torso', [0.319, 0.231, 0.236], enamel, [0, 0.388, 0], 0.042),
    box('chestRim', [0.239, 0.145, 0.052], cream, [0, 0.389, 0.108], 0.019),
    box('chest', [0.206, 0.11, 0.038], joint, [0, 0.389, 0.127], 0.014),
    rod('meter', [-0.05, 0.389, 0.142], [-0.05, 0.389, 0.151], 0.04, brass, 24),
    rod('meterDial', [-0.05, 0.389, 0.151], [-0.05, 0.389, 0.155], 0.032, cream, 24),
    box('meterNeedle', [0.007, 0.03, 0.007], enamel, [-0.047, 0.396, 0.156], 0.002, [0, 0, -0.5]),
    rod('neck', [0, 0.483, 0], [0, 0.57, 0], 0.073, joint),
    rod('collar', [0, 0.495, 0], [0, 0.514, 0], 0.098, cream),
    rod('neckSeal', [0, 0.527, 0], [0, 0.548, 0], 0.082, brass),
    box('helmet', [0.433, 0.274, 0.307], cream, [0, 0.682, 0], 0.054),
    box('brow', [0.448, 0.111, 0.326], enamel, [0, 0.787, -0.003], 0.041),
    box('visorRim', [0.398, 0.216, 0.107], joint, [0, 0.681, 0.125], 0.044),
    box('visor', [0.371, 0.191, 0.094], rubber, [0, 0.681, 0.14], 0.039),
    pipe(
      'mouth',
      [
        [-0.024, 0.628, 0.187],
        [-0.014, 0.618, 0.187],
        [0, 0.615, 0.187],
        [0.014, 0.618, 0.187],
        [0.024, 0.628, 0.187],
      ],
      0.005,
      light,
      8,
    ),
    box('hoodStripe', [0.038, 0.011, 0.253], cream, [0.095, 0.839, -0.003], 0.004),
    box('hoodTrim', [0.038, 0.011, 0.057], cream, [0.095, 0.819, 0.14], 0.004, [Math.PI / 4, 0, 0]),
    box('hoodLip', [0.038, 0.026, 0.009], cream, [0.095, 0.787, 0.157], 0.003),
    rod('aerialSocket', [-0.138, 0.83, -0.04], [-0.138, 0.863, -0.04], 0.022, joint),
    rod('aerial', [-0.138, 0.853, -0.04], [-0.16, 0.947, -0.04], 0.007, brass),
    orb('beacon', [0.029, 0.029, 0.029], '#F44D29', [-0.16, 0.947, -0.04]),
  ]
  for (let i = 0; i < 3; i++) {
    pieces.push(
      box(
        'readout' + i,
        [0.073 - i * 0.015, 0.013, 0.01],
        i === 2 ? brass : light,
        [0.045 - i * 0.0075, 0.417 - i * 0.027, 0.146],
        0.004,
      ),
      box('vent' + i, [0.134, 0.014, 0.012], joint, [0, 0.44 - i * 0.034, -0.216], 0.004),
    )
  }
  for (const [side, s] of [
    ['left', -1],
    ['right', 1],
  ] as const) {
    const x = s * 0.091
    pieces.push(
      lathe(
        side + 'Ear',
        [
          [0, 0],
          [0.071, 0],
          [0.071, 0.034],
          [0.063, 0.042],
          [0, 0.042],
        ],
        joint,
        [s * 0.2, 0.685, -0.004],
        [0, 0, (-s * Math.PI) / 2],
        24,
      ),
      rod(side + 'Headset', [s * 0.24, 0.685, -0.004], [s * 0.254, 0.685, -0.004], 0.052, enamel, 24),
      rod(side + 'Hub', [s * 0.254, 0.685, -0.004], [s * 0.26, 0.685, -0.004], 0.024, cream),
      lathe(
        side + 'Bezel',
        [
          [0, 0],
          [0.073, 0],
          [0.073, 0.018],
          [0.067, 0.024],
          [0, 0.024],
        ],
        panel,
        [x, 0.69, 0.177],
        front,
        32,
      ),
      rod(side + 'Iris', [x, 0.69, 0.2], [x, 0.69, 0.206], 0.061, light, 32),
      orb(side + 'Pupil', [0.046, 0.051, 0.024], '#102338', [x - s * 0.004, 0.69, 0.203]),
      orb(side + 'Glint', [0.018, 0.018, 0.009], '#FFFEF0', [x - 0.016, 0.708, 0.224]),
      orb(side + 'Reflection', [0.007, 0.007, 0.004], light, [x + 0.013, 0.676, 0.226]),
      rod(side + 'Leg', [x, 0.098, 0], [x, 0.248, 0], 0.039, rubber),
      rod(side + 'Shin', [x, 0.106, 0], [x, 0.173, 0], 0.055, cream),
      rod(side + 'ShinStripe', [x, 0.138, 0], [x, 0.151, 0], 0.056, enamel),
      orb(side + 'Knee', [0.049, 0.046, 0.049], joint, [x, 0.192, 0]),
      rod(side + 'Kneecap', [x, 0.192, 0.034], [x, 0.192, 0.053], 0.032, brass),
      box(side + 'Sole', [0.167, 0.043, 0.223], rubber, [x, 0.0215, 0.022], 0.012),
      box(side + 'Boot', [0.161, 0.088, 0.209], enamel, [x, 0.076, 0.022], 0.026),
      box(side + 'Toe', [0.155, 0.075, 0.11], cream, [x, 0.072, 0.085], 0.023),
      ...arm(side, side === 'right' ? lift : 0.22),
    )
  }
  return pieces
}
