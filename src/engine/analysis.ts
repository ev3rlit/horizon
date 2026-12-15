import { drainageRows, finishRows } from './drainage.js'
import { clamp, rad } from './time.js'

/** Clip the centre, not the extent, to keep a constant sampling interval. */
export function analysisRegion(x: number, z: number, span: number) {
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

type Bed = (x: number, z: number) => number
type Region = ReturnType<typeof analysisRegion>

/** Sample the bed, including submerged terrain, at cell centres. */
export function sampleTerrainGrid(bed: Bed, region: Region, side: number) {
  return finishRows(sampleRows(bed, region, side))
}

export function* sampleRows(bed: Bed, region: Region, side: number): Generator<void, AnalysisGrid> {
  if (!Number.isInteger(side) || side < 2 || side > 2049)
    throw new RangeError('격자 크기는 2~2049 사이의 정수여야 합니다.')
  const heights = new Float32Array(side * side)
  const spacing = region.span / side
  for (let row = 0; row < side; row++) {
    const z = region.top + spacing * (row + 0.5)
    for (let col = 0; col < side; col++)
      heights[row * side + col] = bed(region.left + spacing * (col + 0.5), z)
    yield
  }
  return { side, heights, spacing }
}

/** Square samples in metres, west to east (+X), north to south (+Z). */
export interface AnalysisGrid {
  side: number
  heights: Float32Array
  /** Distance between adjacent sample centres, in metres. */
  spacing: number
}

export interface TerrainAnalysis extends AnalysisGrid {
  /** Degrees clockwise from north, towards which the wind blows. */
  heading: number
  /** Degrees above horizontal. */
  slope: Float32Array
  /** Downhill azimuth in degrees, or -1 on flat ground. */
  aspect: Float32Array
  /** Height Laplacian (1/m). Bowls are positive, crests negative. */
  laplacian: Float32Array
  /** Signed local incidence, positive on windward slopes. No distant occluders. */
  exposure: Float32Array
  /** D8 destination index or -1 for a terminal cell. */
  downstream: Int32Array
  /** Contributing cell count, including the cell itself. */
  accumulation: Uint32Array
}

/** Borrows grid.heights unchanged. The caller owns the returned channel arrays. */
export function analyzeTerrain(grid: AnalysisGrid, heading: number): TerrainAnalysis {
  return finishRows(analysisRows(grid, heading))
}

// Grid cells and placement candidates use the same convention. Callers
// supply dh/dx and dh/dz in metres per metre at their own sampling scale.
export function slopeDegrees(dx: number, dz: number) {
  return (Math.atan(Math.sqrt(dx * dx + dz * dz)) * 180) / Math.PI
}

export function downhillDegrees(dx: number, dz: number) {
  return dx === 0 && dz === 0 ? -1 : ((Math.atan2(-dx, dz) * 180) / Math.PI + 360) % 360
}

export function windExposure(slope: number, aspect: number, heading: number) {
  return aspect < 0 ? 0 : -Math.sin(rad(slope)) * Math.cos(rad(aspect - heading))
}

export function* analysisRows(
  { side, heights: h, spacing }: AnalysisGrid,
  heading: number,
): Generator<void, TerrainAnalysis> {
  if (!Number.isFinite(spacing) || spacing <= 0 || !Number.isFinite(heading))
    throw new RangeError('격자 간격과 바람의 진행 방위를 확인하세요.')
  const { area, down } = yield* drainageRows(side, h)
  const slope = new Float32Array(h.length)
  const aspect = new Float32Array(h.length)
  const laplacian = new Float32Array(h.length)
  for (let z = 0; z < side; z++) {
    const bothZ = z > 0 && z + 1 < side
    for (let x = 0; x < side; x++) {
      const i = z * side + x
      const bothX = x > 0 && x + 1 < side
      const west = x ? h[i - 1] : h[i],
        east = x + 1 < side ? h[i + 1] : h[i]
      const north = z ? h[i - side] : h[i],
        south = z + 1 < side ? h[i + side] : h[i]
      // A boundary has a one-sided gradient. Only complete opposite pairs
      // contribute to the Laplacian, so even a tilted plane stays uncurved.
      const dx = (east - west) / ((bothX ? 2 : 1) * spacing)
      const dz = (south - north) / ((bothZ ? 2 : 1) * spacing)
      slope[i] = slopeDegrees(dx, dz)
      aspect[i] = downhillDegrees(dx, dz)
      if (aspect[i] === 360) aspect[i] = 0 // Float32 rounds near north.
      const xx = bothX ? west - h[i] + (east - h[i]) : 0
      const zz = bothZ ? north - h[i] + (south - h[i]) : 0
      laplacian[i] = (xx + zz) / (spacing * spacing)
      if (!Number.isFinite(laplacian[i]))
        throw new RangeError('격자 간격에 비해 표고 차이가 너무 큽니다.')
    }
    yield
  }
  return yield* exposureRows(
    { side, heights: h, spacing, slope, aspect, laplacian, downstream: down, accumulation: area },
    heading,
  )
}

// A preview of a different wind direction must not reroute the drainage
// graph or change the height samples. Project onto the uphill direction.
export function* exposureRows(
  fields: Omit<TerrainAnalysis, 'heading' | 'exposure'>,
  heading: number,
): Generator<void, TerrainAnalysis> {
  if (!Number.isFinite(heading)) throw new RangeError('바람의 진행 방위를 확인하세요.')
  const azimuth = ((heading % 360) + 360) % 360
  const { slope, aspect, side } = fields
  const exposure = new Float32Array(slope.length)
  for (let row = 0; row < side; row++) {
    for (let i = row * side; i < (row + 1) * side; i++) {
      exposure[i] = windExposure(slope[i], aspect[i], azimuth)
    }
    yield
  }
  return { ...fields, heading: azimuth, exposure }
}
