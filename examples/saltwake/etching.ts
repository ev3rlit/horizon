import { beacon, channels, height, lanes, reefs, width, type Lane, type Point } from './content'
// Local, hand-drawn vector plates. Paths are expressed in chart units.
export type Brush = CanvasRenderingContext2D
const paths = new Map<string, Path2D>()
type Paint = string | CanvasGradient
export function mark(c: Brush, path: string, fill?: Paint, stroke?: Paint, w = 1) {
  let p = paths.get(path)
  if (!p) paths.set(path, (p = new Path2D(path)))
  if (fill) {
    c.fillStyle = fill
    c.fill(p)
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = w
    c.stroke(p)
  }
}
export function oval(
  c: Brush,
  x: number,
  y: number,
  rx: number,
  ry: number,
  color: Paint,
  line?: Paint,
  w = 1,
) {
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  c.fillStyle = color
  c.fill()
  if (line) {
    c.strokeStyle = line
    c.lineWidth = w
    c.stroke()
  }
}
export function local(c: Brush, p: Point, f: () => void, s = 1, a = 0) {
  c.save()
  c.translate(p.x, p.y)
  c.scale(s, s)
  c.rotate(a)
  f()
  c.restore()
}
export function halo(c: Brush, p: Point, r: number, color: string) {
  const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0, 7) + '00')
  oval(c, p.x, p.y, r, r, g)
}
export function fade(c: Brush, y: number, end: number, colors: string[]) {
  const g = c.createLinearGradient(0, y, 0, end)
  colors.forEach((k, i) => g.addColorStop(i / (colors.length - 1), k))
  return g
}
function offshore(c: Brush, p: Point, s: number, variant: number, spin: number) {
  local(
    c,
    p,
    () => {
      oval(c, 5, 12, 54, 22, '#05223980')
      mark(c, 'M-49 2Q-57 11 -34 17Q-12 25 19 19T48 6Q52 -2 36 -7L-29 -5Z', '#64edc888', '#b3ffe05e', 2)
      mark(
        c,
        'M-43 -2L-31 -17L-3 -23L26 -16L40 -7L43 7L22 13L19 18L-9 18L-31 13L-43 7Z',
        '#0a2942',
        '#0b2132',
        2,
      )
      mark(
        c,
        'M-41 -2L-24 1L-19 15L-32 11L-43 6ZM-12 4L-2 2L0 17H-11ZM7 2L22 -2L20 14L11 17ZM28 -1L36 -9L39 5L29 11Z',
        '#1a5365',
      )
      mark(c, 'M-40 -1L-28 -15L-7 -22L17 -17L36 -11L39 -3L22 5L2 9L-27 6Z', '#497679', '#8fb6a1', 1.5)
      mark(c, 'M-37 -3L-23 -13L-1 -18L21 -12L34 -6L14 3L-17 2Z', '#184c52')
      mark(
        c,
        'M-41 11l8 4 10 1M-19 17L-13 19H3M25 16L39 11 44 7M-49 8l-6 1M45 1l9 -1',
        undefined,
        '#abffe0',
        1.5,
      )
      if (variant % 3) {
        for (const sign of [-1, 1])
          local(
            c,
            { x: sign * 27, y: -10 },
            () => {
              mark(c, 'M0 6L-9 5L-6 -4L-10 -2L0 -27L8 -6L5 -7L11 5Z', '#123342', '#32655d', 1)
              mark(c, 'M-7 -3L-1 -25L0 -14L-3 -11L-1 -11L-3 1L-9 4L-6 -4Z', '#568d77')
            },
            sign === 1 ? 0.62 : 0.95,
          )
      }
    },
    s,
    spin,
  )
}
export function trail(c: Brush, lane: Lane, stroke: string, w: number) {
  c.beginPath()
  for (const p of channels[lane].points) c.lineTo(p.x, p.y)
  c.strokeStyle = stroke
  c.lineWidth = w
  c.stroke()
}
function coast(c: Brush, spin: number) {
  const sea = fade(c, 0, height, ['#061b35', '#0a4560', '#0c6570', '#0f5666', '#082843', '#061530'])
  c.fillStyle = sea
  c.fillRect(0, 0, width, height)
  let seed = 812
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (const [x, y, r] of [
    [240, 268, 310],
    [670, 307, 430],
    [933, 317, 225],
  ]) {
    halo(c, { x, y }, r, '#2bc49c42')
  }
  for (let j = 0; j < 148; j++) {
    const x = noise() * width,
      y = noise() * height
    for (let i = 0; i < 5; i++) {
      c.beginPath()
      for (let k = 0; k < 64; k++)
        c.lineTo(
          x - 58 + 2 * k + i * 3,
          y + i * 4 + Math.sin(k / 11 + y * 0.05) * 5 + Math.sin(k / 6) * 1.4,
        )
      c.strokeStyle = i === 0 ? '#75ffe112' : '#051e3219'
      c.lineWidth = 0.8
      c.stroke()
    }
  }
  for (let i = 0; i < 2100; i++) {
    const x = width * noise(),
      y = height * noise()
    c.fillStyle = i % 5 === 0 ? '#aaf8d63f' : '#66d8c719'
    c.fillRect(x, y, 1 + noise() * 12, 0.8)
  }
  for (const line of lanes) {
    trail(c, line, '#59ffff0a', 100)
    trail(c, line, '#4cd8c522', 78)
    trail(c, line, '#07243b3e', 61)
    trail(c, line, '#04344960', 44)
    c.setLineDash([2, 9])
    trail(c, line, line === 'north' ? '#cfeccaab' : '#c8f5fdae', 2)
    c.setLineDash([])
  }
  for (const [x, y, s] of [
    [-1, 30, 2],
    [47, 3, 1.78],
    [101, -7, 1.4],
    [189, 17, 0.3],
    [150, 30, 0.53],
    [9, 564, 1.8],
    [80, 593, 1.55],
    [148, 585, 0.7],
    [956, 50, 0.84],
    [1043, 73, 1.9],
    [1091, 96, 2],
    [1075, 177, 0.68],
    [1061, 560, 2.1],
    [998, 591, 1.6],
    [981, 527, 0.42],
    [371, 583, 0.39],
    [87, 306, 0.39],
    [876, 76, 0.31],
  ]) {
    offshore(c, { x, y }, s, x % 5, spin)
  }
  for (const [i, p] of reefs.entries()) offshore(c, p, 1.02, i, spin)
  offshore(c, { x: 985, y: 322 }, 1.98, 0, spin)
  offshore(c, { x: 1036, y: 325 }, 0.74, 1, spin)
  offshore(c, { x: 943, y: 340 }, 0.57, 2, spin)
  const shade = c.createRadialGradient(530, 308, 260, 530, 308, 605)
  shade.addColorStop(0, '#010d2300')
  shade.addColorStop(1, '#010e2375')
  c.fillStyle = shade
  c.fillRect(0, 0, width, height)
}
export function plate(ratio: number, vertical: boolean) {
  const layer = document.createElement('canvas')
  layer.width = Math.round(width * ratio)
  layer.height = Math.round(height * ratio)
  const c = layer.getContext('2d')!
  c.scale(ratio, ratio)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  coast(c, vertical ? Math.PI / 2 : 0)
  return layer
}
export function lighthouse(c: Brush, t: number, lit: boolean, vertical: boolean) {
  const lamp = { x: beacon.x + 20, y: beacon.y - 123 }
  c.save()
  c.translate(lamp.x, lamp.y)
  c.rotate((vertical ? -Math.PI / 2 : 0) + Math.sin(t * 0.46) * 0.67)
  const beam = c.createLinearGradient(0, 0, -760, 0)
  beam.addColorStop(0, lit ? '#fff1a891' : '#e4715733')
  beam.addColorStop(1, '#fff4b200')
  mark(c, 'M0 0L-780 -136V136Z', beam)
  c.restore()
  local(c, { x: lamp.x, y: beacon.y }, () => {
    mark(
      c,
      'M-35 2L-30 -17L-20 -22L-16 -100L-24 -105V-112H24V-105L16 -100L22 -22L31 -17L35 3Q0 17 -35 2Z',
      '#0b2237',
      '#061426',
      3,
    )
    mark(
      c,
      'M-21 -15L-15 -101L15 -101L22 -15Q-5 -4 -21 -15Z',
      fade(c, -100, 0, ['#fff2c8', '#ffc889', '#c17e56']),
    )
    mark(
      c,
      'M-18 -70Q0 -63 18 -70L19 -52Q2 -45 -19 -52ZM-20 -32Q0 -25 20 -32L22 -16Q0 -8 -22 -15Z',
      '#b03737',
    )
    mark(c, 'M5 -100H15L22 -15L9 -11Z', '#3b2b4990')
    mark(c, 'M-16 -95L-20 -16', undefined, '#ffedb8', 2)
    mark(c, 'M-6 1V-16A6 6 0 0 1 6 -16V2ZM-6 -81V-90H0V-81ZM-6 -39V-46H0V-39Z', '#0a3648')
    mark(c, 'M-23 -112L-27 -110L-26 -116H26L27 -110H23L15 -103H-15Z', '#12364a', '#ebb86b', 1.3)
    mark(c, 'M-16 -116V-137H16V-116Z', lit ? '#ffe798' : '#351827', '#082235', 2)
    mark(c, 'M-21 -137Q-19 -149 0 -155Q20 -147 21 -137Z', '#b03a34', '#071930', 2)
    mark(
      c,
      'M-21 -137H20M0 -154V-172M-7 -151L-12 -138M-10 -118V-137M8 -118V-137',
      undefined,
      '#f3bf75',
      1.8,
    )
    mark(c, 'M0 -172L18 -168L10 -163L18 -160L0 -162Z', '#ff6757')
    if (lit) {
      halo(c, { x: 0, y: -126 }, 62 + Math.sin(t * 3) * 4, '#ffba3688')
      halo(c, { x: 0, y: -126 }, 27, '#fff27ccf')
      oval(c, 0, -126, 6, 9, '#fffde6')
      mark(c, 'M-35 -126H35', undefined, '#fff7d9b5', 1.5)
    }
  })
}
export function vessel(c: Brush, p: Point, t: number, flip: boolean) {
  local(
    c,
    { x: p.x, y: p.y + Math.sin(t * 3.5) * 1.5 },
    () => {
      oval(c, -1, 10, 24, 6, '#02163094')
      mark(c, 'M-27 5L-35 8L-20 11L-6 13L17 12L29 6L23 11L11 15L-19 15Z', '#adf5db')
      mark(c, 'M-21 -4L-10 1H8L24 -5L17 7L9 11H-13L-20 7Z', '#331d39', '#120e26', 2.5)
      mark(c, 'M-20 -3L-9 2H9L24 -4M-14 6L1 8L12 6', undefined, '#e08456', 1.8)
      mark(c, 'M0 3L-3 -33M-15 -22L9 -25', undefined, '#17172b', 2.6)
      mark(c, 'M-12 -24Q-3 -17 -16 -5Q2 -9 14 -5Q19 -19 8 -26Z', '#d64b48', '#24152e', 1.8)
      mark(c, 'M-12 -24L8 -26L-7 -21L-9 -14ZM-1 -32L-14 -32L-9 -29L-16 -27L-2 -28Z', '#ff8d56')
      mark(c, 'M3 -23L7 -16L3 -11L-1 -16Z', '#ffefd0')
      mark(c, 'M-7 5H-5M3 5H5', undefined, '#f8d474', 2)
    },
    1,
    Math.sin(t * 4) * 0.045 + (flip ? -0.12 : 0.03),
  )
}
