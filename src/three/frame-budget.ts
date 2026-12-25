import { rasterSize } from '../../packages/engine/src/policy'

// Conservative capacity for the graph-owned preview targets of one stage.
// Keep room for the full-size color and diagnostic paths simultaneously, so
// opening the inspector cannot change the camera raster under the artist.
// Bytes for drivers, the swap chain, asset buffers, shadows, sky and mirrors
// are outside this budget. Renderer.info.memory tracks a different set.
export function previewTargetBytes(width: number, height: number, samples: number, refraction = false) {
  if (
    ![width, height].every((n) => Number.isSafeInteger(n) && n > 0) ||
    !Number.isSafeInteger(samples) ||
    samples < 0
  )
    throw new RangeError('잘못된 렌더 타깃 크기 또는 표본 수입니다.')
  const pixels = width * height
  const hdr = pixels * (8 + 4) * (samples > 1 ? samples + 1 : 1)
  const surfaces = pixels * (3 * 8 + 4)
  const river = refraction ? pixels * 8 : 0
  // Three r187 BloomNode owns a half-size bright pass and five horizontal
  // and vertical RGBA16F pairs. It floors sizes, unlike the depth hierarchy.
  let bloom = 0
  let pyramid = 0
  for (let scale = 2; scale <= 32; scale *= 2) {
    const area = Math.floor(width / scale) * Math.floor(height / scale)
    bloom += area * 8 * (scale === 2 ? 3 : 2)
  }
  while (width > 1 || height > 1) {
    width = Math.ceil(width / 2)
    height = Math.ceil(height / 2)
    pyramid += width * height * 4
  }
  return { hdr, surfaces, bloom, pyramid, river, total: hdr + surfaces + bloom + pyramid + river }
}

export function validatePreviewBudget(bytes: number | undefined, samples: number, refraction = false) {
  if (bytes === undefined) return
  const minimum = previewTargetBytes(1, 1, samples, refraction).total
  if (!Number.isSafeInteger(bytes) || bytes < minimum)
    throw new RangeError(`미리보기 타깃 예산은 ${minimum}바이트 이상의 정수여야 합니다.`)
}

export function previewRaster(
  width: number,
  height: number,
  scale: number,
  maximum: number,
  samples: number,
  budget?: number,
  refraction = false,
) {
  validatePreviewBudget(budget, samples, refraction)
  const size = rasterSize(width, height, scale, maximum)
  if (budget === undefined || previewTargetBytes(...size, samples, refraction).total <= budget)
    return size
  // Ceil/round on long, thin rasters makes a square-root estimate unreliable.
  // Resolve the largest integer long edge that fits when the window changes.
  let low = 1
  let high = Math.max(...size)
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = rasterSize(width, height, scale, mid)
    if (previewTargetBytes(...candidate, samples, refraction).total <= budget) low = mid
    else high = mid - 1
  }
  return rasterSize(width, height, scale, low)
}
