import { clamp } from '../engine/time'
import type { TerrainView } from '../engine/runtime'

export function chart(x: number, z: number, span: number) {
  if (![x, z, span].every(Number.isFinite) || span <= 0 || span > 32000)
    throw new RangeError('지도 범위를 확인하세요.')
  const half = span / 2,
    edge = 16000 - half
  const left = clamp(x, -edge, edge) - half
  const top = clamp(z, -edge, edge) - half
  return {
    span,
    left,
    top,
    point: (u: number, v: number) => [left + clamp(u) * span, top + clamp(v) * span] as const,
    uv: (x: number, z: number) => [(x - left) / span, (z - top) / span] as const,
  }
}

// Normalised slope from central differences. Light always arrives from
// the northwest, so the graphic stays legible during lighting edits.
// Yield row boundaries for cancellation and incremental presentation.
export function* relief(
  terrain: Pick<TerrainView, 'bed' | 'level'>,
  frame: ReturnType<typeof chart>,
  n: number,
  rgba: Uint8ClampedArray,
) {
  if (!Number.isInteger(n) || n < 2 || rgba.length !== 4 * n * n)
    throw new RangeError('지도 크기를 확인하세요.')
  const step = frame.span / n
  const interval = frame.span >= 16000 ? 125 : frame.span >= 2000 ? 50 : frame.span >= 500 ? 10 : 2
  const heights = new Float32Array(n * n)
  const { level = -Infinity } = terrain
  for (let row = 0; row < n; row++) {
    const z = frame.top + step * (row + 0.5)
    for (let col = 0; col < n; col++)
      heights[row * n + col] = terrain.bed(frame.left + step * (col + 0.5), z)
    yield
  }
  const datum = Number.isFinite(level) ? level : 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const k = y * n + x,
        i = 4 * k,
        h = heights[k]
      const w = heights[k - (x ? 1 : 0)],
        e = heights[k + (x < n - 1 ? 1 : 0)]
      const a = heights[k - (y ? n : 0)],
        b = heights[k + (y < n - 1 ? n : 0)]
      if (h <= level) {
        const deep = Math.exp((h - level) * 0.24)
        rgba[i] = 14 + deep * 13
        rgba[i + 1] = 39 + deep * 43
        rgba[i + 2] = 54 + deep * 48
      } else {
        // Twice the physical slope to keep fine relief visible at low zoom.
        const dx = (e - w) / step,
          dz = (b - a) / step
        const cosine = (0.6 * dx + 0.6 * dz + 0.53) / Math.sqrt(dx * dx + dz * dz + 1)
        const contour = Math.floor(h / interval) !== Math.floor(Math.min(w, a) / interval)
        const brightness = clamp(0.67 + 0.61 * cosine, 0.21, 1.31) * (contour ? 0.79 : 1)
        const alt = clamp((h - datum) / 1150)
        const snow = clamp((alt - 0.5) * 2)
        rgba[i] = (72 + 138 * alt) * brightness
        rgba[i + 1] = (90 + 118 * alt) * brightness
        rgba[i + 2] = (78 + 64 * alt + 78 * snow) * brightness
      }
      rgba[i + 3] = 255
    }
    yield
  }
}
