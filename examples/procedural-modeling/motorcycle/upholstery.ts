import { seat, seatProfile } from './body.ts'
import * as modeling from 'everlight-engine/modeling'

// Follow the same Catmull-Rom section and height control as the cushion.
// The dashed thread sits above a rolled leather welt on both sides.
function seam(side: number, t: number, s: number, offset = 0.8): modeling.ModelPoint {
  const i = Math.floor(t),
    u = t - i
  const [z, y, w, h] = seatProfile[i].map((_, k) => {
    const [a, b, c, d] = [-1, 0, 1, 2].map((n) => seatProfile[i + n][k])
    return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)))
  })
  const x = (w + offset) * Math.sqrt(1 - s * s) * (1 - 0.15 * s)
  return [side * x, ['+', y + h * s, ['*', 0.5 * (1 + s), ['-', '$saddleHeight', 790]]], z]
}

export function upholsteredSaddle() {
  const trim = modeling.mirrors((side) => {
    const edge = (offset: number) =>
      Array.from({ length: 61 }, (_, i) => {
        const dip = Math.max(0, 1 - Math.min(i, 60 - i) / 3)
        return seam(side, 1.08 + (i * 5.4) / 60, -0.09, offset - 10 * dip * dip)
      })
    const stitches = Array.from({ length: 32 }, (_, i) => {
      const t = 1.18 + (i * 5.21) / 32
      return modeling.tube(
        'thread',
        [
          seam(side, t, 0.09, -2.3),
          seam(side, t + 0.02, 0.09, 0.6),
          seam(side, t + 0.055, 0.09, 1.05),
          seam(side, t + 0.09, 0.09, 0.6),
          seam(side, t + 0.11, 0.09, -2.3),
        ],
        1.25,
        8,
      )
    })
    return modeling.parts(
      modeling.tube('leather', edge(0.75), 4, 10),
      modeling.tube('thread', edge(4), 1.1, 8),
      ...stitches,
    )
  })
  return modeling.definition(seat(trim), { saddleHeight: 'length.mm' })
}
