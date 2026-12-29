// Four authoring inputs, six known points plus a round trip at zero strength.
// The extra 33 mm crop puts several periods of both signals on screen.
export const span = 0.033
export const size = 128
export const paintEdges = [
  [0, 1],
  [2, 3],
  [4, 5],
]
export const reliefEdges = [
  [1, 2],
  [2, 4],
  [0, 5],
]
export function strokes(maxDepth) {
  if (!(Number.isFinite(maxDepth) && maxDepth > 0)) throw Error('Invalid depth bound')
  const off = { lumaSizeM: 0.007, normalSizeM: 0.011, normalDepthM: 0, lumaDetail: 0 }
  const paint = { ...off, lumaDetail: 0.46 }
  const both = { ...paint, normalDepthM: Math.min(0.0009, maxDepth / 2) }
  const coarse = { ...both, lumaSizeM: 0.014 }
  const fine = { ...both, normalSizeM: 0.005 }
  const pores = { ...fine, lumaDetail: 0 }
  return [off, paint, both, coarse, fine, pores, { ...pores, normalDepthM: 0 }]
}
export const edits = [
  ...paintEdges.map(([a, b]) => ({ a, b, axis: 'luma' })),
  ...reliefEdges.map(([a, b]) => ({ a, b, axis: 'normal' })),
  { a: 0, b: 6, axis: 'zero' },
]
export const planes = {
  color: ['color', 0, 3],
  alpha: ['color', 3, 1],
  normal: ['normal', 0, 3],
  height: ['height', 0, 1],
  occlusion: ['orm', 0, 1],
  displayRoughness: ['orm', 1, 1],
  metallic: ['orm', 2, 1],
}

export function compare(a, b) {
  const changes = {}
  for (const [key, [field, start, count]] of Object.entries(planes)) {
    let pixels = 0,
      max = 0,
      sum = 0
    const x = a[field],
      y = b[field]
    if (x.length !== size * size * 4 || x.length !== y.length) throw Error('Incomplete plane')
    for (let i = start; i < x.length; i += 4) {
      let peak = 0
      for (let j = i; j < i + count; j++) {
        const d = Math.abs(x[j] - y[j])
        if (d > peak) peak = d
        sum += d
      }
      if (peak > 0) pixels++
      if (peak > max) max = peak
    }
    changes[key] = [pixels, max, sum]
  }
  return changes
}
