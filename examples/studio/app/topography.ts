import { clamp } from '../../../packages/engine/src/time'
import {
  analysisRegion as chart,
  sampleRows,
  analysisRows,
  exposureRows,
  type AnalysisGrid,
  type TerrainAnalysis,
} from '../../../packages/engine/src/analysis'
import type { TerrainView } from '../../../packages/engine/src/runtime'
import { paintAnalysis, type MapLayer } from './analysis-map'

export { chart }

// The map owns only the current footprint. A layer change reuses the last
// complete samples. Cancelling a generator never publishes partial arrays.
export function mapSource(
  terrain: Pick<TerrainView, 'bed' | 'level'>,
  frame: ReturnType<typeof chart>,
  n: number,
) {
  if (!Number.isInteger(n) || n < 2) throw new RangeError('지도 크기를 확인하세요.')
  let grid: AnalysisGrid | undefined
  let fields: TerrainAnalysis | undefined
  return function* paint(rgba: Uint8ClampedArray, layer: MapLayer, heading: number) {
    if (rgba.length !== 4 * n * n) throw new RangeError('지도 크기를 확인하세요.')
    if (!grid) grid = yield* sampleRows(terrain.bed, frame, n)
    if (layer === 'relief') {
      yield* shade(grid, frame.span, terrain.level, rgba)
      return
    }
    if (!fields) fields = yield* analysisRows(grid, heading)
    else if (fields.heading !== heading) fields = yield* exposureRows(fields, heading)
    yield* paintAnalysis(fields, layer, rgba)
    return fields
  }
}

export function* relief(
  terrain: Pick<TerrainView, 'bed' | 'level'>,
  frame: ReturnType<typeof chart>,
  n: number,
  rgba: Uint8ClampedArray,
) {
  yield* mapSource(terrain, frame, n)(rgba, 'relief', 0)
}

// Light always arrives from the northwest, independent of lighting edits.
function* shade(
  { heights, side: n, spacing: step }: AnalysisGrid,
  span: number,
  level = -Infinity,
  rgba: Uint8ClampedArray,
) {
  const interval = span >= 16000 ? 125 : span >= 2000 ? 50 : span >= 500 ? 10 : 2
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
