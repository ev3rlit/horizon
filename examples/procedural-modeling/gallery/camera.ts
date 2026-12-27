import { box, lathe, orb, rod, type Piece, type V } from './kit.js'

const nickel = '#d9d5be'
const dark = '#222934'
const brass = '#d8a34e'
const leather = '#934427'
const front: V = [Math.PI / 2, 0, 0]

/** A fixed bayonet supports a telescoping barrel. Both lenses advance on the same focus rack. */
function lens(name: string, y: number, extension: number): Piece[] {
  const axis = (z: number): V => [0, y, z]
  const focus = (z: number): V => axis(z + extension)
  return [
    lathe(
      name + 'Mount',
      [
        [0, 0],
        [0.399, 0],
        [0.399, 0.06],
        [0.375, 0.084],
        [0, 0.084],
      ],
      nickel,
      axis(0.617),
      front,
    ),
    rod(name + 'Slide', axis(0.695), focus(0.779), 0.337, dark, 32),
    rod(name + 'Index', focus(0.76), focus(0.796), 0.354, brass, 32),
    lathe(
      name + 'Barrel',
      [
        [0, 0],
        [0.366, 0],
        [0.383, 0.017],
        [0.383, 0.101],
        [0.366, 0.118],
        [0, 0.118],
      ],
      dark,
      focus(0.79),
      front,
    ),
    rod(name + 'Rim', focus(0.904), focus(0.922), 0.35, nickel, 32),
    lathe(
      name + 'Bezel',
      [
        [0, 0],
        [0.322, 0],
        [0.31, 0.033],
        [0.24, 0.033],
        [0.22, 0.01],
        [0, 0.01],
      ],
      '#111826',
      focus(0.919),
      front,
    ),
    lathe(
      name + 'Glass',
      [
        [0, 0],
        [0.229, 0],
        [0.215, 0.024],
        [0.18, 0.042],
        [0.14, 0.051],
        [0, 0.051],
      ],
      '#287e89',
      focus(0.926),
      front,
    ),
    rod(name + 'Iris', focus(0.975), focus(0.982), 0.142, '#12394b', 24),
    rod(name + 'Pupil', focus(0.981), focus(0.988), 0.099, '#0a1321', 10),
    orb(
      name + 'Highlight',
      [0.047, 0.033, 0.012],
      '#cdfcf0',
      [-0.068, y + 0.074, 0.984 + extension],
      [0, 0, 0.65],
    ),
    orb(name + 'Spot', [0.018, 0.018, 0.009], '#94d5e1', [0.069, y - 0.055, 0.99 + extension]),
  ]
}

/** Twin-lens reflex camera. Each local unit spans 65 mm in the assembled object. */
export function camera(mm = 2.6): Piece[] {
  if (!Number.isFinite(mm) || mm < 0 || mm > 16.25)
    throw RangeError('Focus extension must be in [0, 16.25] mm')
  const extension = mm / 65
  const body = [
    box('body', [1.45, 1.96, 1.1], dark, [0, 1.035, -0.016], 0.086),
    box('foot', [1.42, 0.1, 1.09], nickel, [0, 0.05, -0.016], 0.03),
    box('shoulder', [1.5, 0.148, 1.15], nickel, [0, 1.996, -0.016], 0.043),
    box('back', [1.34, 1.78, 0.055], leather, [0, 1.01, -0.568], 0.022),
    box('doorFrame', [1.37, 1.832, 0.073], nickel, [0, 1.01, 0.548], 0.027),
    box('door', [1.294, 1.765, 0.05], dark, [0, 1.01, 0.595], 0.017),
    box('hoodBase', [1.24, 0.106, 0.962], dark, [0, 2.104, -0.035], 0.029),
    box('hoodTrim', [1.2, 0.055, 0.944], brass, [0, 2.157, -0.035], 0.015),
    box('hood', [1.145, 0.128, 0.89], dark, [0, 2.228, -0.035], 0.036),
    box('hoodCatch', [0.42, 0.064, 0.118], nickel, [0, 2.218, 0.417], 0.013),
    box('badge', [0.55, 0.073, 0.038], '#34485a', [0, 1.999, 0.567], 0.01),
    ...[-1, 0, 1].map((i) =>
      box('mark' + (i + 1), [0.079, 0.028, 0.016], i ? nickel : brass, [i * 0.11, 2.0, 0.591], 0.004),
    ),
  ]
  const trim = [-1, 1].flatMap((sign) => {
    const side = sign > 0 ? 'right' : 'left'
    return [
      box(side + 'Leather', [0.052, 1.74, 0.946], leather, [0.719 * sign, 1.015, -0.016], 0.024),
      box(side + 'Grip', [0.12, 1.534, 0.03], leather, [0.548 * sign, 1.012, 0.62], 0.011),
      ...[0.188, 1.823].map((y, i) =>
        rod(side + 'Pin' + i, [sign * 0.556, y, 0.612], [sign * 0.556, y, 0.639], 0.034, nickel, 12),
      ),
      rod(side + 'Lug', [sign * 0.723, 1.732, 0.193], [sign * 0.79, 1.732, 0.193], 0.069, nickel),
      rod(side + 'Button', [sign * 0.788, 1.732, 0.193], [sign * 0.821, 1.732, 0.193], 0.093, brass, 20),
    ]
  })
  const winding = [
    rod('dialBase', [0.736, 1.116, 0.002], [0.801, 1.116, 0.002], 0.313, nickel, 32),
    rod('dial', [0.8, 1.116, 0.002], [0.915, 1.116, 0.002], 0.276, dark, 32),
    rod('dialFace', [0.91, 1.116, 0.002], [0.931, 1.116, 0.002], 0.207, brass, 32),
    rod('crankHub', [0.924, 1.116, 0.002], [0.985, 1.116, 0.002], 0.093, nickel),
    box('crank', [0.06, 0.478, 0.108], nickel, [0.975, 0.936, 0.137], 0.024, [-Math.atan(0.75), 0, 0]),
    rod('crankPin', [0.979, 0.761, 0.268], [1.15, 0.761, 0.268], 0.067, dark),
    rod('crankCap', [1.145, 0.761, 0.268], [1.17, 0.761, 0.268], 0.069, brass),
    rod('focusDial', [-0.73, 1.24, 0.021], [-0.91, 1.24, 0.021], 0.253, dark, 24),
    rod('focusCover', [-0.9, 1.24, 0.021], [-0.925, 1.24, 0.021], 0.196, nickel, 24),
    rod('shutterMount', [0.49, 0.347, 0.617], [0.49, 0.347, 0.712], 0.113, nickel),
    rod('shutter', [0.49, 0.347, 0.704], [0.49, 0.347, 0.756], 0.08, '#da3925'),
  ]
  return [
    ...body,
    ...trim,
    ...winding,
    ...lens('finder', 1.435, extension),
    ...lens('taking', 0.565, extension),
  ]
}
