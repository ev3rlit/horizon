import { PNG } from 'pngjs'

// Each PNG stores linear scalar data, never display colours or map overlays.
function encode(side, sample) {
  const codes = Uint16Array.from({ length: side * side }, (_, i) => sample(i))
  return PNG.sync.write(
    { width: side, height: side, data: Buffer.from(codes.buffer) },
    { bitDepth: 16, colorType: 0, inputColorType: 0, inputHasAlpha: false },
  )
}

function* channels(fields) {
  const { side, heights, laplacian, aspect, downstream, accumulation } = fields
  let low = Infinity,
    high = -Infinity,
    bend = 0
  for (let i = 0; i < heights.length; i++) {
    low = Math.min(low, heights[i])
    high = Math.max(high, heights[i])
    bend = Math.max(bend, Math.abs(laplacian[i]))
  }
  for (const [id, unit, min, max] of [
    ['heights', 'm', low, high],
    ['slope', 'degrees', 0, 90],
    ['laplacian', '1/m', -bend, bend],
    ['exposure', 'ratio', -1, 1],
    ['accumulation', 'log2(cells)', 0, Math.log2(side * side)],
  ]) {
    const step = (max - min) / 65535
    const sample = (i) => {
      const value = id === 'accumulation' ? Math.log2(accumulation[i]) : fields[id][i]
      return step === 0 ? 0 : Math.round((value - min) / step)
    }
    yield { id, sample, encoding: { unit, offset: min, step } }
  }
  // Keep the undefined direction separate from north. Bin centres wrap at 360°.
  yield {
    id: 'aspect',
    sample: (i) => (aspect[i] < 0 ? 65535 : Math.round((aspect[i] * 65535) / 360) % 65535),
    encoding: { unit: 'degrees', offset: 0, step: 360 / 65535, noData: 65535 },
  }
  // Compare row and column, not just linear index deltas (ambiguous on 2x2 grids).
  const compass = [8, 1, 2, 7, 0, 3, 6, 5, 4]
  yield {
    id: 'downstream',
    sample: (i) => {
      const j = downstream[i]
      if (j < 0) return 0
      const dx = (j % side) - (i % side),
        dz = Math.floor(j / side) - Math.floor(i / side)
      return compass[4 + dz * 3 + dx]
    },
    encoding: { codes: ['sink', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] },
  }
}

export function maskLayout(side, tiles = 1) {
  if (!Number.isInteger(tiles) || tiles < 1 || tiles > 16 || side % tiles !== 0)
    throw new RangeError('한 축의 타일 수는 격자 한 변을 나누어떨어지게 하는 1~16의 정수여야 합니다.')
  const interior = side / tiles,
    halo = tiles === 1 ? 0 : 1
  return { tiles, interior, halo, stored: interior + 2 * halo, edge: 'clamp' }
}

// Use the complete catchment to compute both D8 and the quantizer. Cutting
// earlier would invent sinks and incompatible height scales along every seam.
export function* maskImages(fields, tiles = 1) {
  const { side } = fields
  const { interior, halo, stored } = maskLayout(side, tiles)
  const bounded = (n) => Math.max(0, Math.min(side - 1, n))
  for (const { id, sample, encoding } of channels(fields)) {
    if (tiles === 1) {
      yield { id, bytes: encode(side, sample), encoding }
      continue
    }
    for (let row = 0; row < tiles; row++)
      for (let column = 0; column < tiles; column++) {
        const left = column * interior,
          top = row * interior
        const bytes = encode(stored, (j) => {
          const x = bounded(left + (j % stored) - halo)
          const z = bounded(top + Math.floor(j / stored) - halo)
          return sample(z * side + x)
        })
        yield { id, bytes, encoding, tile: { column, row, left, top } }
      }
  }
}
