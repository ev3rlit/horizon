// Shared by the native source map reader and device preview. One histogram bin
// spans .001 degrees, smaller than the directional quantization of RGB8 normals.
export function normalProfile(normal, count, stride, peak, mask, maskStride = 1, alpha = 0) {
  const bins = new Uint32Array(180001)
  if (
    normal.length !== count * stride ||
    stride < 3 ||
    peak <= 0 ||
    (mask && mask.length !== count * maskStride)
  )
    throw Error('normal layout')
  let n = 0,
    nz = 0,
    zero = 0,
    sumX = 0,
    sumY = 0,
    sumXY = 0
  for (let i = 0; i < count; i++) {
    if (mask && mask[i * maskStride + alpha] === 0) continue
    const k = stride * i,
      x = 2 * normal[k] - peak,
      y = 2 * normal[k + 1] - peak,
      z = 2 * normal[k + 2] - peak
    const d = x * x + y * y + z * z
    if (d === 0) {
      zero++
      continue
    }
    if (z < 0) nz++
    const theta = (Math.atan2(Math.sqrt(x * x + y * y), z) * 180) / Math.PI
    bins[Math.round(theta * 1000)]++
    sumX += (x * x) / d
    sumY += (y * y) / d
    sumXY += (x * y) / d
    n++
  }
  const percentile = (p) => {
    let b = 0
    for (let j = 0; j < bins.length; j++) {
      b += bins[j]
      if (b >= Math.ceil(n * p)) return j / 1000
    }
    throw Error('invalid quantile')
  }
  const anisotropy = sumX + sumY ? Math.hypot(sumX - sumY, 2 * sumXY) / (sumX + sumY) : 0
  return {
    visible: n,
    negativeZ: nz,
    undefined: zero,
    angles: n ? [0.1, 0.5, 0.9, 0.99].map(percentile) : null,
    anisotropy: +anisotropy.toFixed(6),
  }
}
