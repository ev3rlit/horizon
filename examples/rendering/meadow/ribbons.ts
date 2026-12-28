import { drawBands, type Band } from './planting'

// Keep every root. At grazing incidence the far silhouette is determined
// by the base and its moving tip. Subdivide stems only inside these radii.
// A whole 16×16 cell crosses at once, after its last member has morphed.
export const batch = 16
export const area = batch * batch
export const rootsPerDraw = (band: RibbonBand) => (band.id === 'filaments' ? area : 1)
export const bladeJoin = 20
export const earJoin = 26
// Integrate the three bent trapezoids (width × vertical span) and
// convert to a trapezoid from the same root to the same tip.
// t = i/3, y = t - .51*curl*t³, width = 1 - .963*t².
// Sharing some width with the tip preserves grazing-angle coverage when
// only the upper few centimetres clear the other plants.
export const tipFraction = 0.094
export function taperArea(curl: number) {
  let area = 0
  for (let i = 0; i < 3; i++) {
    const a = i / 3,
      b = (i + 1) / 3
    area += (2 - 0.963 * (a * a + b * b)) * (b - a - 0.51 * curl * (b * b * b - a * a * a))
  }
  return area
}
export const bladeTaper = (curl: number) => taperArea(curl) / (1 - 0.51 * curl)
export const taperShader = `(${taperArea(0)}-${taperArea(0) - taperArea(1)}*curl)/(1.-.51*curl)`
export type RibbonBand =
  | (Band & { until?: number })
  | {
      id: 'filaments' | 'spikes'
      step: number
      from: 0
      to: number
      width: number
      height: number
      vertices: number
      after: number
      until?: never
    }
export function sourceLayer(
  id: Extract<RibbonBand, { from: 0 }>['id'],
): Exclude<Extract<RibbonBand, { from: 0 }>['id'], 'filaments' | 'spikes'>
export function sourceLayer(id: RibbonBand['id']): Band['id']
export function sourceLayer(id: RibbonBand['id']) {
  return id === 'filaments' ? 'blades' : id === 'spikes' ? 'ears' : id
}
export function ribbons(source: readonly Band[]): RibbonBand[] {
  return drawBands(source).flatMap<RibbonBand>((b) => {
    if (b.id !== 'blades' && b.id !== 'ears') return [b]
    const blade = b.id === 'blades'
    const limit = blade ? bladeJoin : earJoin
    return b.to <= limit
      ? [b]
      : [
          { ...b, until: limit },
          { ...b, id: blade ? 'filaments' : 'spikes', vertices: blade ? 3 : 8, after: limit },
        ]
  })
}
