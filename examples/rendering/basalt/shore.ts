import type { archipelago } from './geometry'
import { coast, type Island } from './island'

// A metre per texel covers the bay and its headlands. Bake from the submitted
// triangles and the island survey once, so every view sees the same coastline.
export const shoreSide = 1024
export function shoreline(
  { height }: Pick<Island, 'height'>,
  { vertices: v, mesh }: ReturnType<typeof archipelago>,
) {
  const n = shoreSide,
    origin = n / 2
  const h = new Float32Array(n * n).fill(-5)
  for (let j = -coast.span / 2; j < coast.span / 2; j++)
    for (let i = -coast.span / 2; i < coast.span / 2; i++)
      h[(j + origin) * n + i + origin] = height(i, j)
  for (let offset = 0; offset < mesh.length; offset += 3) {
    const a = mesh[offset] * 4,
      b = mesh[offset + 1] * 4,
      c = mesh[offset + 2] * 4
    const x = v[a] + origin,
      z = v[a + 2] + origin
    const bx = v[b] - v[a],
      bz = v[b + 2] - v[a + 2]
    const cx = v[c] - v[a],
      cz = v[c + 2] - v[a + 2]
    const minX = Math.max(0, Math.ceil(x + Math.min(0, bx, cx)))
    const maxX = Math.min(n - 1, Math.floor(x + Math.max(0, bx, cx)))
    const minZ = Math.max(0, Math.ceil(z + Math.min(0, bz, cz)))
    const maxZ = Math.min(n - 1, Math.floor(z + Math.max(0, bz, cz)))
    const det = bx * cz - bz * cx
    if (minX > maxX || minZ > maxZ || Math.abs(det) < 1e-6) continue
    for (let j = minZ; j <= maxZ; j++)
      for (let i = minX; i <= maxX; i++) {
        const u = ((i - x) * cz - (j - z) * cx) / det
        const w = ((j - z) * bx - (i - x) * bz) / det
        if (u < 0 || w < 0 || u + w > 1) continue
        const k = j * n + i
        h[k] = Math.max(h[k], v[a + 1] * (1 - u - w) + v[b + 1] * u + v[c + 1] * w)
      }
  }
  // Eight-neighbour chamfer distance for the breaking waves. Do not wrap
  // samples at the map edges. Sweep incoming sunlight along (1/3, .16, 1).
  const distance = new Float32Array(n * n),
    shadow = new Float32Array(n * n)
  const data = new Uint8Array(n * n * 4)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      distance[k] =
        h[k] >= 0
          ? 0
          : Math.min(
              32,
              i ? distance[k - 1] + 1 : 32,
              j ? distance[k - n] + 1 : 32,
              j && i ? distance[k - n - 1] + Math.SQRT2 : 32,
              j && i < n - 1 ? distance[k - n + 1] + Math.SQRT2 : 32,
            )
    }
  for (let j = n - 1; j >= 0; j--)
    for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i,
        more = j < n - 1,
        right = i < n - 1,
        dx = Number(j % 3 === 0)
      distance[k] = Math.min(
        distance[k],
        right ? distance[k + 1] + 1 : 32,
        more ? distance[k + n] + 1 : 32,
        more && i ? distance[k + n - 1] + Math.SQRT2 : 32,
        more && right ? distance[k + n + 1] + Math.SQRT2 : 32,
      )
      shadow[k] = Math.max(h[k], more && i + dx < n ? shadow[k + n + dx] - 0.16 : 0, 0)
      data[k * 4] = Math.min(255, Math.max(0, Math.round(h[k] * 2)))
      data[k * 4 + 1] = Math.min(255, Math.round(distance[k] * 8))
      data[k * 4 + 2] = Math.min(255, Math.round(shadow[k] * 32))
      data[k * 4 + 3] = 255
    }
  return data
}
