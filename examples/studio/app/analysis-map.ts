import type { TerrainAnalysis } from '../../../packages/engine/src/analysis'
import { clamp, mix } from '../../../packages/engine/src/time'

export const mapLayers = {
  relief: '기본 지형',
  slope: '경사',
  aspect: '사면향',
  laplacian: '볼록·오목',
  accumulation: '집수와 유로',
  exposure: '바람 노출',
}

export type MapLayer = keyof typeof mapLayers
type Layer = Exclude<MapLayer, 'relief'>

// Colour and labels share the same stops as the canvas. The aspect ramp
// wraps at north, and has a separate colour for cells without a downhill.
const teal = [89, 222, 195],
  amber = [250, 179, 98],
  dark = [29, 37, 51]
export const legends = {
  slope: { stops: [dark, teal, amber], labels: ['0°', '30°', '60° 이상'] },
  aspect: {
    stops: [teal, [114, 152, 248], [232, 127, 163], amber, teal],
    labels: ['북', '동', '남', '서', '북'],
  },
  laplacian: { stops: [amber, dark, teal], labels: ['볼록', '평면', '오목'] },
  accumulation: {
    stops: [dark, [33, 136, 174], [178, 251, 233]],
    labels: ['1셀', '64셀', '4,096셀 이상'],
  },
  exposure: { stops: [[116, 156, 246], dark, amber], labels: ['풍하', '중립', '풍상'] },
}

export function layerGradient(layer: Layer) {
  const stops = legends[layer].stops.map((rgb) => 'rgb(' + rgb.join(',') + ')')
  return 'linear-gradient(to right, ' + stops.join(',') + ')'
}

function intensity(fields: TerrainAnalysis, layer: Layer, i: number) {
  switch (layer) {
    case 'slope':
      return fields.slope[i] / 60
    case 'aspect':
      return fields.aspect[i] / 360
    case 'laplacian':
      return 0.5 + 2.5 * fields.laplacian[i] * fields.spacing
    case 'accumulation':
      return Math.log2(fields.accumulation[i]) / 12
    case 'exposure':
      return 0.5 + fields.exposure[i]
  }
}

export function* paintAnalysis(fields: TerrainAnalysis, layer: Layer, rgba: Uint8ClampedArray) {
  const { stops } = legends[layer]
  const n = fields.side
  for (let row = 0; row < n; row++) {
    for (let i = row * n; i < (row + 1) * n; i++) {
      const t = clamp(intensity(fields, layer, i)) * (stops.length - 1)
      const k = Math.min(stops.length - 2, Math.floor(t))
      const flat = layer === 'aspect' && fields.aspect[i] < 0
      for (let c = 0; c < 3; c++)
        rgba[4 * i + c] = flat ? dark[c] : mix(stops[k][c], stops[k + 1][c], t - k)
      rgba[4 * i + 3] = 255
    }
    yield
  }
}

export function mapCell(n: number, u: number, v: number) {
  if (u < 0 || v < 0 || u > 1 || v > 1) return undefined
  return Math.min(n - 1, Math.floor(u * n)) + n * Math.min(n - 1, Math.floor(v * n))
}

export function describeCell(fields: TerrainAnalysis, layer: Layer, i: number) {
  switch (layer) {
    case 'slope':
      return fields.slope[i].toFixed(1) + '°'
    case 'aspect':
      return fields.aspect[i] < 0 ? '방향 없음' : (Math.round(fields.aspect[i]) % 360) + '°'
    case 'laplacian':
      return fields.laplacian[i].toPrecision(3) + ' m⁻¹'
    case 'accumulation': {
      const count = fields.accumulation[i]
      const area = count * fields.spacing ** 2
      const size = area >= 1e6 ? (area / 1e6).toFixed(2) + ' km²' : area.toFixed(1) + ' m²'
      return count.toLocaleString('ko-KR') + '셀 · ' + size
    }
    case 'exposure':
      return fields.exposure[i].toFixed(3)
  }
}

// Coordinates of cell centres in the map SVG. The D8 graph strictly descends.
export function drainageLine(fields: TerrainAnalysis, start: number) {
  const points: string[] = []
  const n = fields.side
  for (let i = start; i >= 0; i = fields.downstream[i])
    points.push((i % n) + 0.5 + ',' + (Math.floor(i / n) + 0.5))
  return points.join(' ')
}
