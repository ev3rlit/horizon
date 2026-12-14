import { channels } from './drainage.js'
import { clamp } from './time.js'

export interface ElevationGrid {
  id: string
  side: number
  heights: Float32Array
  readonly channels?: Float32Array
  readonly detail?: Pick<ElevationGrid, 'side' | 'heights'>
}

// Gzipped square grid of little-endian uint16, 1/8 m, offset −1024 m.
// Keep decompression out of the frame loop and enforce the limit as it streams.
async function unpack(bytes: Uint8Array<ArrayBuffer>, scale: number, base: number) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > 2 * 2049 * 2049) throw new RangeError('표고 자료가 2049 × 2049 표본을 초과했습니다.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  const side = Math.sqrt(length / 2)
  if (!Number.isInteger(side) || side < 2) throw new Error('표고 자료가 정사각형 격자가 아닙니다.')
  const packed = new Uint8Array(length)
  let offset = 0
  for (const c of chunks) {
    packed.set(c, offset)
    offset += c.length
  }
  const view = new DataView(packed.buffer)
  const heights = new Float32Array(side * side)
  for (let i = 0; i < heights.length; i++) heights[i] = view.getUint16(i * 2, true) * scale + base
  return { side, heights }
}

// Optional high-resolution ground surveys have their own vertical encoding.
// Apply the decompression limit independently and keep legacy grids unchanged.
export async function decodeElevation(
  id: string,
  bytes: Uint8Array<ArrayBuffer>,
  inset?: Uint8Array<ArrayBuffer>,
): Promise<ElevationGrid> {
  const [{ side, heights }, detail] = await Promise.all([
    unpack(bytes, 1 / 8, -1024),
    inset && unpack(inset, 1 / 32, -256),
  ])
  let field: Float32Array | undefined
  return {
    id,
    side,
    heights,
    ...(detail && { detail }),
    get channels() {
      return (field ??= channels(side, heights))
    },
  }
}

// Monotone on each segment, even at cliffs with a flat top. The harmonic
// mean of the two secants is a slope limiter for equal sample spacing.
function slope(a: number, b: number) {
  return a * b > 0 ? (2 * a * b) / (a + b) : 0
}
function cubic(p: number, q: number, r: number, s: number, u: number) {
  const a = slope(q - p, r - q),
    b = slope(r - q, s - r)
  return q + (r - q) * u * u * (3 - 2 * u) + u * (1 - u) * ((1 - u) * a - u * b)
}
export function readElevation(
  grid: Pick<ElevationGrid, 'side' | 'heights'>,
  x: number,
  z: number,
  h = grid.heights,
) {
  const n = grid.side
  const scale = (n - 1) / 32000
  const ix = clamp((x + 16000) * scale, 0, n - 1),
    iz = clamp((z + 16000) * scale, 0, n - 1)
  const i = Math.floor(ix),
    j = Math.floor(iz)
  function row(z: number) {
    const k = clamp(z, 0, n - 1) * n
    return cubic(
      h[k + Math.max(0, i - 1)],
      h[k + i],
      h[k + Math.min(n - 1, i + 1)],
      h[k + Math.min(n - 1, i + 2)],
      ix - i,
    )
  }
  return cubic(row(j - 1), row(j), row(j + 1), row(j + 2), iz - j)
}
