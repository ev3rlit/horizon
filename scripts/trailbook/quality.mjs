// Compare raster scales independently of monitor interpolation or tone
// management. Read display-referred luma in 8x8 windows and align pixel
// centres before bilinear enlargement. The numbers compare these views
// with the same renderer at native resolution, never with photographs.
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

function luminance(bytes) {
  const { width, height, data } = PNG.sync.read(bytes)
  const y = new Float32Array(width * height)
  for (let i = 0; i < y.length; i++)
    y[i] = data[4 * i] * 0.2126 + data[4 * i + 1] * 0.7152 + data[4 * i + 2] * 0.0722
  return { width, height, y }
}
export function quality(base, small) {
  const { width: w, height: h, y: a } = luminance(base)
  const { width: sw, height: sh, y: b } = luminance(small)
  assert.ok(w % 8 === 0 && h % 8 === 0 && w * sh === h * sw && sw <= w)
  const scale = sw / w
  const bins = new Uint32Array(256)
  let difference = 0,
    total = 0
  const round = (n) => +n.toFixed(5)
  for (let sy = 0; sy < h; sy += 8)
    for (let sx = 0; sx < w; sx += 8) {
      let s = 0,
        t = 0,
        q = 0,
        r = 0,
        u = 0
      for (let j = sy; j < sy + 8; j++) {
        const v = Math.min(sh - 1, Math.max(0, (j + 0.5) * scale - 0.5))
        const row = Math.floor(v)
        const low = sw * row,
          high = sw * Math.min(sh - 1, row + 1)
        const fy = v - row
        for (let i = sx; i < sx + 8; i++) {
          const x = Math.min(sw - 1, Math.max(0, (i + 0.5) * scale - 0.5))
          const l = Math.floor(x),
            right = Math.min(sw - 1, l + 1)
          const fx = x - l
          const p = a[i + j * w]
          const m =
            (1 - fy) * ((1 - fx) * b[low + l] + fx * b[low + right]) +
            fy * ((1 - fx) * b[high + l] + fx * b[high + right])
          const d = Math.abs(p - m)
          difference += d
          bins[Math.round(d)]++
          s += p
          t += m
          q += p * p
          r += m * m
          u += p * m
        }
      }
      const ma = s / 64,
        mb = t / 64
      const c = 2.55 ** 2,
        d = 7.65 ** 2
      total +=
        (((2 * ma * mb + c) / (ma * ma + mb * mb + c)) * (2 * (u / 64 - ma * mb) + d)) /
        ((q + r) / 64 - ma * ma - mb * mb + d)
    }
  let p99 = 0,
    sum = bins[0]
  while (sum < 0.99 * w * h) sum += bins[++p99]
  return {
    scale,
    lumaMae: round(difference / (w * h)),
    lumaP99: p99,
    ssim8: round((64 * total) / (w * h)),
  }
}
