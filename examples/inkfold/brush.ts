export type Brush = CanvasRenderingContext2D
export type Point = { x: number; y: number }
export const ink = '#16292b',
  cinnabar = '#bb3d2a',
  pine = '#286053',
  milk = '#fffae8'
// Fixed grain belongs to the illustration. It has no access to the journey's random stream.
export function grain(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
export function layer(w: number, h: number) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  return el.getContext('2d')!
}
const paths = new Map<string, Path2D>()
export function shape(c: Brush, d: string, fill: string, stroke?: string, weight = 1) {
  let path = paths.get(d)
  if (!path) {
    path = new Path2D(d)
    paths.set(d, path)
  }
  c.fillStyle = fill
  c.fill(path)
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = weight
    c.stroke(path)
  }
}
export function spot(c: Brush, x: number, y: number, w: number, h: number, color: string, angle = 0) {
  c.beginPath()
  c.ellipse(x, y, w, h, angle, 0, 2 * Math.PI)
  c.fillStyle = color
  c.fill()
}
export function line(
  c: Brush,
  x: number,
  y: number,
  X: number,
  Y: number,
  width: number,
  color: string,
) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(X, Y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
export function local(c: Brush, x: number, y: number, draw: () => void, size = 1, angle = 0) {
  c.save()
  c.translate(x, y)
  if (angle) c.rotate(angle)
  if (size !== 1) c.scale(size, size)
  draw()
  c.restore()
}
export function paper(c: Brush, w: number, h: number, seed: number, density = 1) {
  const rnd = grain(seed)
  for (let i = 0; i < w * h * density * 0.047; i++) {
    const x = rnd() * w,
      y = rnd() * h,
      k = rnd()
    const color = k < 0.27 ? '#452d1413' : k < 0.5 ? '#fffdeb38' : '#80673a0d'
    if (i % 5 === 1) {
      const tilt = (rnd() - 0.5) * 3
      line(c, x, y, x + 1 + rnd() * 7, y + tilt, 0.25 + rnd() * 0.79, color)
    } else ((c.fillStyle = color), c.fillRect(x, y, 0.4 + 1.7 * rnd(), 0.3 + 1.3 * rnd()))
  }
}
export function dry(
  c: Brush,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number,
  color: string,
  seed: number,
) {
  const rnd = grain(seed),
    l = Math.hypot(x2 - x1, y2 - y1)
  local(
    c,
    x1,
    y1,
    () => {
      c.fillStyle = color
      c.beginPath()
      c.moveTo(0, 0)
      for (let i = 0; i <= 20; i++) c.lineTo((i * l) / 20, (rnd() + 1.4) * r * 0.23)
      for (let i = 20; i >= 0; i--) c.lineTo((i * l) / 20, -(rnd() + 1.4) * r * 0.23)
      c.fill()
      for (let i = 0; i < 12; i++) {
        const h = (rnd() - 0.5) * r * 1.8,
          u = (rnd() - 0.5) * r * 3
        line(c, u, h, l - u, (rnd() - 0.5) * r * 0.48 + h, 0.15 + r * rnd() * 0.09, color)
      }
    },
    1,
    Math.atan2(y2 - y1, x2 - x1),
  )
}
export function stamp(c: Brush, x: number, y: number, r: number, color: string) {
  const rnd = grain(437)
  local(c, x, y, () => {
    for (let i = 0; i < 4; i++) {
      c.beginPath()
      const begin = rnd() * Math.PI * 2
      for (let j = 0; j < 101; j++) {
        const angle = begin + j * 0.056
        const distance = r * (1 + 0.028 * rnd() - 0.014 * i)
        const a = distance * Math.cos(angle),
          b = distance * Math.sin(angle)
        if (!j) c.moveTo(a, b)
        else c.lineTo(a, b)
      }
      c.strokeStyle = color
      c.lineWidth = r * (0.055 + 0.03 * rnd())
      c.stroke()
    }
    for (let i = 0; i < 75; i++) {
      const a = rnd() * Math.PI * 2,
        rad = r * (0.85 + rnd() * 0.24)
      spot(c, rad * Math.cos(a), rad * Math.sin(a), r * 0.023, r * rnd() * 0.08, color, a)
    }
  })
}
