import { random, saturate } from './basin'

/** Eight seed-grown cutouts. Red is value, green is the amount of ripened
 * seed or leaf edge, blue is the small flower accent. Alpha is area. */
export function herbarium(side: number) {
  const pixels = new Uint8Array(side * side * 4)
  const draw = random(719)
  const w = side / 4,
    h = side / 2
  for (let i = 0; i < 8; i++) {
    const offset = (i % 4) * w + Math.floor(i / 4) * h * side
    function ink(x: number, y: number, r: number, value: number, ear = 0, petal = 0) {
      for (let b = Math.max(1, Math.floor(y - r)); b <= Math.min(h - 2, y + r + 1); b++)
        for (let a = Math.max(1, Math.floor(x - r)); a <= Math.min(w - 2, x + r + 1); a++) {
          const alpha = saturate(r + 0.58 - Math.hypot(a - x, b - y))
          if (!alpha) continue
          const p = 4 * (offset + a + b * side)
          const prior = (pixels[p + 3] * (1 - alpha)) / 255
          const weight = alpha / (prior + alpha)
          pixels[p] = Math.round(pixels[p] * (1 - weight) + weight * saturate(value) * 255)
          pixels[p + 1] = Math.round(pixels[p + 1] * (1 - weight) + weight * saturate(ear) * 255)
          pixels[p + 2] = Math.round(pixels[p + 2] * (1 - weight) + weight * saturate(petal) * 255)
          pixels[p + 3] = Math.round(255 * (prior + alpha))
        }
    }
    const reed = i === 2 || i === 3
    const broad = i === 4 || i === 5
    const heads = i === 1 || i === 3 || i === 7
    const drift = i >= 6
    const count = broad ? 13 : reed ? 39 : drift ? 51 : 56
    for (let k = 0; k < count; k++) {
      const t = draw(),
        u = draw(),
        v = draw()
      const foot = w * (0.5 + (t - 0.5) * (drift ? 0.55 : 0.34))
      const reach =
        (0.32 + 0.63 * draw()) * (1 - 0.6 * Math.abs(t - 0.5)) * (heads && k % 7 !== 0 ? 0.74 : 1)
      const bend =
        (u - 0.5) * w * (reed ? 0.46 : drift ? 0.54 : 0.8) + (t - 0.5) * w * (drift ? 0.43 : 0.27)
      const point = (p: number) => [
        foot + bend * p * p + (v - 0.5) * 6 * p,
        h - 2 - reach * h * (p - ((0.42 * Math.abs(bend)) / w) * p * p * p),
      ]
      const brightness = (drift ? 0.44 : 0.36) + 0.52 * draw()
      const r = broad ? 0.72 : 0.27 + draw() * (reed ? 0.67 : drift ? 0.31 : 0.42)
      const n = Math.ceil(h * 1.6 * reach)
      for (let j = 0; j < n; j++) {
        const p = j / n
        const [x, y] = point(p)
        const l = brightness * (0.35 + 0.72 * p)
        ink(x, y, r * (1 - 0.83 * p * p), l)
        if (broad && j % 10 === 1 && p > 0.32) {
          const dir = j % 20 === 1 ? -1 : 1
          const span = (4 + draw() * 7) * (1 - p * 0.65)
          for (let a = 0; a < 11; a++) {
            const q = a / 10
            ink(
              x + dir * q * span,
              y - q * span * 0.6 + 2 * q * q,
              Math.sin(q * Math.PI) * 1.38 + 0.22,
              l * (0.84 + 0.52 * q),
              0.07,
            )
          }
        }
      }
      if (heads && k % 7 === 0) {
        const [x, y] = point(1)
        const lean = bend * 0.21 + 1.7
        for (let j = 0; j < 34; j++) {
          const p = j / 34
          const x0 = x + p * lean
          const y0 = y - p * (reed ? 16 : 12)
          const width = (1 - p * p) * (reed ? 0.98 : 1.8)
          ink(x0, y0, 0.47, 0.82, 0.72)
          ink(
            x0 + (draw() - 0.5) * width * 1.75,
            y0 - draw() * 2,
            0.38 + draw() * 0.28,
            0.57 + 0.33 * draw(),
            0.21 + 0.41 * draw(),
          )
        }
      }
      if (i === 5 && k % 5 === 0) {
        const [x, y] = point(1)
        for (let z = 0; z < 8; z++) ink(x + draw() * 4 - 2, y - draw() * 7, 1.32, 0.99, 0.24, 0.8)
      }
    }
  }
  return pixels
}
