import * as T from 'three'
import { Facets, random, tau, type Point } from './geometry.js'

const gold = '#e1a34e',
  stone = '#857781',
  slate = '#475468',
  cloth = '#146579'
const cap: Point = [Math.PI / 2, 0, 0]
function disc(f: Facets, color: string, r: number, tube: number, y: number) {
  f.add(new T.TorusGeometry(r, tube, 4, 64), color, [0, y, 0], cap)
}
function fort(f: Facets, at: Point, size: number, roof: boolean) {
  const [x, y, z] = at
  const stone = '#77758b',
    roofTint = '#354962'
  f.tube(stone, [x, y + size * 1.5, z], size * 0.61, size * 0.83, 3 * size, 9)
  f.tube('#b6a299', [x, y + size * 2.91, z], size * 0.83, size * 0.6, 0.34 * size, 9)
  f.tube(slate, [x, y + size * 3.12, z], size * 0.81, size * 0.84, 0.09 * size, 9)
  for (let i = 0; i < 9; i++) {
    const a = (i * tau) / 9
    const p = (r: number, h: number): Point => [
      x + size * r * Math.sin(a),
      y + h * size,
      z + size * r * Math.cos(a),
    ]
    f.box(stone, p(0.683, 3.314), [0.26 * size, 0.326 * size, 0.323 * size], [0, a, 0])
    f.box('#293146', p(0.664, 1.94), [0.101 * size, 0.53 * size, 0.089 * size], [0, a, 0])
  }
  if (roof) {
    f.tube(roofTint, [x, y + size * 4, z], 0.03, size * 0.93, 2.05 * size, 9)
    f.tube(gold, [x, y + size * 5.2, z], 0.01, size * 0.054, 0.7 * size, 7)
    f.plate(
      cloth,
      [
        [0, 0],
        [1.03 * size, -0.09 * size],
        [0.62 * size, -0.21 * size],
        [0.95 * size, -0.35 * size],
        [0, -0.29 * size],
      ],
      0.01,
      [x, y + size * 5.43, z],
    )
  }
}

function pennant(f: Facets, x: number, z: number, scale: number, tint: string) {
  const y = 3.1 * scale
  const p = (a: number, b: number, c: number): Point => [x + a * scale, y + b * scale, z + c * scale]
  f.rod('#523c3a', p(0, -3.6, 0), p(0, 0.32, 0), 0.047 * scale)
  f.rod(gold, p(-0.53, 0, 0), p(0.53, 0, 0), 0.041 * scale)
  f.gem(gold, p(0, 0.4, 0), [0.1 * scale, 0.18 * scale, 0.1 * scale])
  f.plate(
    tint,
    [
      [-0.391, 0],
      [0.391, 0],
      [0.391, -1.31],
      [0, -1.69],
      [-0.391, -1.31],
    ].map(([a, b]): [number, number] => [a * scale, b * scale]),
    0.04,
    p(0, 0, 0.03),
  )
  for (const side of [-1, 1]) {
    f.rod(gold, p(side * 0.343, -0.032, 0.083), p(side * 0.343, -1.29, 0.083), 0.012 * scale)
    f.rod(gold, p(side * 0.343, -1.29, 0.083), p(0, -1.61, 0.083), 0.012 * scale)
    f.rod(gold, p(0, -0.83, 0.084), p(side * 0.23, -0.427, 0.084), 0.027 * scale)
  }
  f.gem('#ffd68b', p(0, -0.713, 0.088), [0.085 * scale, 0.36 * scale, 0.031 * scale])
}

// Solid scenery is batched once. There is no per-frame rebuild of the arena.
export function citadel() {
  const f = new Facets()
  const rand = random(714)
  const one = (colors: string[]) => colors[Math.floor(rand() * colors.length)]
  for (let i = -11; i <= 11; i++) {
    const x = i * 4.4,
      z = -35 + rand() * 9,
      h = 9 + rand() * 11
    f.tube(one(['#8099be', '#686a8b', '#626c97']), [x, -5, z], 0.32, 8, h, 6, [
      0,
      rand() * 3,
      rand() * 0.45 - 0.225,
    ])
  }
  for (let i = -12; i <= 12; i++) {
    const x = i * 2.13,
      z = -18 + rand() * 4,
      h = 5 + rand() * 10
    f.gem(one(['#424969', '#425577', '#60658a']), [x, -6, z], [3, h * 0.61, 3], 0, [0, rand() * 3, 0])
  }
  f.gem('#445670', [-4, -6.1, -14], [7.3, 6.6, 5], 1)
  f.box('#78788a', [-4, -0.21, -14], [7.5, 2, 2.8])
  for (const [x, y, z, s] of [
    [-7, 0, -12, 0.85],
    [-5.6, 0.05, -14, 1.25],
    [-4, 0, -16, 1.72],
    [-2.1, 0, -13, 1],
    [-0.9, -0.19, -12, 0.72],
  ])
    fort(f, [x, y, z], s, true)
  for (const side of [-1, 1]) {
    fort(f, [side * 6, -2.35, -5.8], 1.54, false)
    f.box(stone, [side * 5, -0.36, -4.5], [3.1, 0.77, 1.44])
    for (let i = 0; i < 18; i++) {
      const x = (3.25 + rand() * 5.7) * side,
        z = -3.4 - rand() * 7.5,
        h = 0.9 + rand() * 2.6
      f.rod('#544440', [x, -1, z], [x, h * 0.58, z], 0.064)
      for (let n = 0; n < 3; n++) {
        const r = h * (0.324 - n * 0.056)
        f.tube(
          one(['#123a50', '#295a64', '#11364c', '#3b6971']),
          [x, (0.34 + n * 0.207) * h - 0.7, z],
          0,
          r,
          0.6 * h,
          6,
        )
      }
    }
  }
  // The bridge behind the duelling dais.
  f.box(stone, [0, -0.88, -4.6], [16, 1.2, 1.42])
  for (let i = -7; i <= 7; i++) {
    f.box('#92868a', [i * 0.93, -0.16, -4.03], [0.904, 0.479, 0.42])
    if (i % 2 === 0) f.box('#ae9991', [i * 0.93, 0.223, -4.03], [0.574, 0.37, 0.441])
  }
  pennant(f, -3.52, -2.59, 1.19, cloth)
  pennant(f, 3.52, -2.59, 1.19, '#8d3644')
  for (let i = 0; i < 12; i++) {
    const angle = (tau * i) / 12,
      rad = 5.26
    f.gem(
      one([slate, '#596276', '#756571']),
      [Math.sin(angle) * rad, -1.39, Math.cos(angle) * rad],
      [1.42, 1.49 * rand(), 1.52],
    )
  }
  f.tube(slate, [0, -0.68, 0], 4.74, 5, 0.88, 32)
  f.tube('#ebbe6a', [0, -0.257, 0], 4.63, 4.73, 0.074, 32)
  f.tube('#736574', [0, -0.116, 0], 4.56, 4.68, 0.225, 32)
  for (let ring = 0; ring < 5; ring++) {
    const inner = ring * 0.88 + 0.03,
      r = inner + 0.853,
      steps = 8 + ring * 7
    for (let i = 0; i < steps; i++) {
      const a = (tau * (i + ring * 0.427)) / steps,
        b = a + tau / steps - 0.009
      const p = (s: number, d: number): [number, number] => [Math.sin(s) * d, Math.cos(s) * d]
      f.plate(
        one(['#978788', '#b4988f', '#aa928a', '#a39191', '#988991']),
        [p(a, inner), p(a, r), p(b, r), p(b, inner)],
        0.038,
        [0, 0.022, 0],
        cap,
      )
    }
  }
  disc(f, '#f6d083', 2.632, 0.027, 0.032)
  disc(f, '#624b48', 2.733, 0.029, 0.032)
  disc(f, gold, 3.56, 0.022, 0.031)
  disc(f, gold, 0.864, 0.027, 0.033)
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12
    f.plate(
      '#76574d',
      [
        [0, 0.14],
        [0.107, 0.622],
        [0, i % 2 ? 1.334 : 2.18],
        [-0.107, 0.622],
      ],
      0.008,
      [0, 0.038, 0],
      [Math.PI / 2, 0, a],
    )
    f.gem(gold, [Math.sin(a) * 2.93, 0.036, Math.cos(a) * 2.93], [0.077, 0.029, 0.164], 0, [0, a, 0])
  }
  // Broken masonry and amber grass frame the near edges.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 27; i++) {
      const x = side * (2.32 + rand() * 1.52),
        z = 1.06 + rand() * 2.025,
        s = 0.12 + rand() * 0.39
      f.gem(one([slate, '#67505b', '#605561']), [x, 0.059, z], [s, s * 0.71, s * 0.93], 0, [
        0,
        rand() * 3,
        0,
      ])
      for (let j = 0; j < 3; j++)
        f.rod(
          one(['#c9984d', '#b2753b', '#ffce62']),
          [x, 0.09, z],
          [x + rand() * 0.4 - 0.2, 0.25 + rand() * 0.51, z + rand() * 0.2],
          0.029,
          0.002,
          3,
        )
    }
  }
  return f.build()
}

export function plinth() {
  const f = new Facets()
  f.tube('#142735', [0, -0.148, 0], 1.174, 1.196, 0.246, 48)
  f.tube('#35505a', [0, -0.059, 0], 1.079, 1.176, 0.11, 48)
  for (const [radius, y] of [
    [1.09, -0.017],
    [1.175, -0.103],
    [1.19, -0.22],
    [0.89, 0],
  ])
    disc(f, gold, radius, 0.012, y)
  for (let i = 0; i < 16; i++) {
    const a = (tau * i) / 16
    f.gem('#ffd996', [Math.cos(a), 0, Math.sin(a)], [0.022, 0.006, 0.062], 0, [0, -a, 0])
  }
  return f.build()
}

/** A painted sky on the far plane, behind independently projected scenery. */
export function sky() {
  const c = document.createElement('canvas')
  c.width = 1280
  c.height = 1024
  const g = c.getContext('2d')!
  const gradient = g.createLinearGradient(0, 0, 0, c.height)
  for (const [t, color] of [
    [0, '#436a91'],
    [0.18, '#a4bed1'],
    [0.365, '#f8c09b'],
    [0.53, '#f9cf9f'],
    [0.82, '#6b7390'],
    [1, '#504358'],
  ] as const)
    gradient.addColorStop(t, color)
  g.fillStyle = gradient
  g.fillRect(0, 0, c.width, c.height)
  const cx = 850,
    cy = 308
  const halo = g.createRadialGradient(cx, cy, 27, cx, cy, 343)
  halo.addColorStop(0, '#fff7cfff')
  halo.addColorStop(0.7, '#ffcb874e')
  halo.addColorStop(1, '#ffcb8700')
  g.fillStyle = halo
  g.fillRect(0, 0, c.width, c.height)
  const rand = random(1)
  for (let i = 0; i < 41; i++) {
    const x = rand() * 1280,
      y = 72 + rand() * 315,
      s = 10 + rand() * 53
    g.fillStyle = y > 175 ? '#fff4db32' : '#d7eaef1a'
    g.beginPath()
    g.moveTo(x - s * 3, y)
    g.lineTo(x - s, y - s * 0.2)
    g.lineTo(x, y - s * 0.58)
    g.lineTo(x + s, y - s * 0.29)
    g.lineTo(x + s * 3, y)
    g.fill()
  }
  g.fillStyle = '#fff8da'
  g.beginPath()
  g.arc(cx, cy, 49, 0, tau)
  g.fill()
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  return map
}
