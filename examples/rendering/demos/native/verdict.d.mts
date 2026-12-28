type Quantiles = Readonly<{ n: number; p50: number | null; p95: number | null; mean: number | null }>
type Image = Readonly<{ width: number; height: number; data: ArrayLike<number> }>
export function quantiles(input: number[]): Quantiles
export function difference(
  a: Image,
  b: Image,
): Readonly<{
  pixels: number
  changed: number
  over2: number
  over2Percent: number
  p99: number
  max: number
  meanAbsolute: number
  rmse: number
  ranges: number[][]
}>
/** The CLI validates the untrusted contents of each raw recording on read. */
export function measure(raw: unknown): Readonly<{
  gpu: Quantiles
  cpu: Quantiles
  missing: Record<string, number>
  wallPerFrame: number
  throughput: number
  passes: number | null
  draws: number | null
  uploadedBytes: number | null
  geometry?: { path: string; resident: number; pending: number; selectedTriangles: number }
  lighting?: { totalTiles: number; usedTiles: Quantiles }
  raster?: {
    totalTiles: number
    active: Quantiles
    overflow: number
    fullClearBytes: number
    clearedBytes: Quantiles
  }
}>
export function verdict(
  dir: string,
): Readonly<{
  stage: string
  diagnostic: boolean
  env: unknown
  source: string
  reference: string
  rows: Record<string, unknown>
}>
