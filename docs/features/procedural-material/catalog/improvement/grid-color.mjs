// materialBake's render target stores associated color for hardware filtering.
// Its restore shader divides by max(alpha, 1e-8). A CPU MaterialTile has already
// been unassociated by bakeMaterial. Convert exactly once, after hashing the raw plane.
export function colorForComparison(rgba, backend) {
  if (backend === 'cpu') return rgba
  if (!['webgpu', 'webgl2'].includes(backend) || rgba.length % 4) throw Error('material color layout')
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3]
    if (!(alpha >= 0 && alpha <= 1)) throw Error('material coverage')
    if (alpha === 1) continue
    const divisor = Math.max(1e-8, alpha)
    for (let c = 0; c < 3; c++) rgba[i + c] /= divisor
  }
  return rgba
}
