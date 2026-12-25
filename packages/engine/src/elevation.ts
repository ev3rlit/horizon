import { channels } from './drainage.js'
import { elevationOrigin, elevationSpan, maxElevationSide } from './elevation-frame.js'
import { monotoneFloatGrid } from './field/grid.js'

export interface ElevationGrid {
  id: string
  side: number
  heights: Float32Array
  readonly channels?: Float32Array
}

// Gzipped square grid of little-endian uint16, 1/8 m, offset −1024 m.
// Keep decompression out of the frame loop and enforce the limit as it streams.
export async function decodeElevation(id: string, bytes: Uint8Array<ArrayBuffer>) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > 2 * maxElevationSide * maxElevationSide)
        throw new RangeError('표고 자료가 2049 × 2049 표본을 초과했습니다.')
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
  for (let i = 0; i < heights.length; i++) heights[i] = view.getUint16(i * 2, true) / 8 - 1024
  let field: Float32Array | undefined
  return {
    id,
    side,
    heights,
    get channels() {
      return (field ??= channels(side, heights))
    },
  }
}

export function readElevation(grid: ElevationGrid, x: number, z: number, h = grid.heights) {
  const n = grid.side
  const scale = (n - 1) / elevationSpan
  const ix = Math.min(n - 1, Math.max(0, (x - elevationOrigin) * scale)),
    iz = Math.min(n - 1, Math.max(0, (z - elevationOrigin) * scale))
  return monotoneFloatGrid(h, n, n, ix, iz)
}
