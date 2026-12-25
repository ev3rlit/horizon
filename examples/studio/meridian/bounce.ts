import { pivotHeight, receiverTilt, westAzimuth } from './world'
// The receiver subtends most of the hemisphere above the camp. Integrate
// reflected sunlight on its actual mesh, sharing evaluations on smooth
// rings but keeping the normals on either side of a folded edge distinct.
export function receiverSamples(
  vertices: Float32Array,
  indices: Uint32Array,
  first: number,
  count: number,
) {
  let base = Infinity,
    last = 0
  for (let j = first; j < first + count; j++) {
    base = Math.min(base, indices[j])
    last = Math.max(last, indices[j])
  }
  const remap = new Uint32Array(last + 1 - base)
  const unique = new Map<string, number>()
  const points: number[] = []
  for (let i = base; i <= last; i++) {
    const v = 7 * i
    if (vertices[v + 6] !== 20) continue
    const [x, y, z, nx, ny, nz] = vertices.subarray(v, v + 6)
    const key = [x, y, z, nx, ny, nz].map((n) => Math.round(n * 1e4)).join(',')
    let slot = unique.get(key)
    if (slot === undefined) {
      slot = points.length / 8
      unique.set(key, slot)
      points.push(x, y, z, 0, nx, ny, nz, 0)
    }
    remap[i - base] = slot
  }
  if (!unique.size) throw new Error('Station 07 is missing from the first draw')
  const directions = new Float32Array(4 * 256)
  for (let j = 0; j < 256; j++) {
    const y = (j + 0.5) / 256,
      r = Math.sqrt(1 - y * y),
      a = j * Math.PI * (3 - Math.sqrt(5))
    directions.set([Math.cos(a) * r, -y, Math.sin(a) * r, 1 / y], 4 * j)
  }
  const patches = emitterPatches(vertices, indices, first, count, remap, base)
  return { base, remap, points: new Float32Array(points), directions, patches, size: unique.size }
}

// Area quadrature for the return trip from oxide to salt. Bin the actual
// triangles by azimuth and slant range. Keep the foot separate from the
// shell even when both pass through the same annulus at the bearing.
function emitterPatches(
  vertices: Float32Array,
  indices: Uint32Array,
  first: number,
  count: number,
  remap: Uint32Array,
  base: number,
) {
  const cells = new Map<number, { sum: Float64Array; nodes: number[] }>()
  for (let i = first; i < first + count; i += 3) {
    const a = indices[i] * 7,
      b = indices[i + 1] * 7,
      c = indices[i + 2] * 7
    if (vertices[a + 6] !== 20 || vertices[a + 4] > 0.53) continue
    const ux = vertices[b] - vertices[a],
      uy = vertices[b + 1] - vertices[a + 1],
      uz = vertices[b + 2] - vertices[a + 2]
    const vx = vertices[c] - vertices[a],
      vy = vertices[c + 1] - vertices[a + 1],
      vz = vertices[c + 2] - vertices[a + 2]
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5
    if (area < 1e-7) continue
    const x = (vertices[a] + vertices[b] + vertices[c]) / 3 - 64
    const z = (vertices[a + 2] + vertices[b + 2] + vertices[c + 2]) / 3 - 94
    const y = (vertices[a + 1] + vertices[b + 1] + vertices[c + 1]) / 3
    const sector = Math.floor((Math.atan2(z, x) / Math.PI + 1) * 24) % 48
    const ring =
      vertices[a + 4] >= 0 ? Math.floor(y / 9) : 6 + Math.floor(Math.hypot(x, z, y - pivotHeight) / 15)
    const key = sector + ring * 48
    const cell = cells.get(key) ?? { sum: new Float64Array(7), nodes: [] as number[] }
    cells.set(key, cell)
    cell.sum[6] += area
    cell.nodes.push(a, b, c)
    for (let k = 0; k < 6; k++)
      cell.sum[k] += (vertices[a + k] + vertices[b + k] + vertices[c + k]) * (area / 3)
  }
  const data = new Float32Array(cells.size * 8)
  let j = 0
  for (const { sum, nodes } of cells.values()) {
    const w = sum[6]
    const nx = sum[3],
      ny = sum[4],
      nz = sum[5]
    const norm = Math.hypot(nx, ny, nz)
    const x = sum[0] / w,
      y = sum[1] / w,
      z = sum[2] / w
    let best = Infinity,
      sample = 0
    for (const v of nodes) {
      const dist = (vertices[v] - x) ** 2 + (vertices[v + 1] - y) ** 2 + (vertices[v + 2] - z) ** 2
      if (dist < best) {
        sample = remap[v / 7 - base]
        best = dist
      }
    }
    data.set([x, y, z, w, nx / norm, ny / norm, nz / norm, sample], j)
    j += 8
  }
  return data
}

// Static footprint of sky occlusion and the diffuse return from distant
// receivers. Only projected solid angles are stored. The sun, sand and
// atmospheric illumination are evaluated on the GPU each frame.
export const atlasSide = 2048
const spacing = 16
export function receiverFootprints(receivers: number[][]) {
  const data = new Uint8Array(atlasSide * atlasSide * 2)
  // Station 07 already has a bidirectional exchange over its actual shell.
  for (const [x, z, k] of receivers.slice(1)) {
    const tilt = receiverTilt(x, z, k)
    const radius = k * (tilt ? 75.9 : 174)
    const h = k * (tilt ? 58 : 108)
    const cx = x + k * 18 * Math.sin(tilt) * Math.sin(westAzimuth)
    const cz = z + k * 18 * Math.sin(tilt) * Math.cos(westAzimuth)
    const ix = Math.floor(cx / spacing) + atlasSide / 2
    const iz = Math.floor(cz / spacing) + atlasSide / 2
    const bound = Math.ceil((radius + h * 4.5) / spacing)
    for (let j = Math.max(iz - bound, 0); j <= Math.min(iz + bound, atlasSide - 1); j++) {
      for (let i = Math.max(ix - bound, 0); i <= Math.min(ix + bound, atlasSide - 1); i++) {
        const dx = (i + 0.5 - atlasSide / 2) * spacing - cx
        const dz = (j + 0.5 - atlasSide / 2) * spacing - cz
        const d2 = dx * dx + dz * dz
        const a = h * h + d2 - radius * radius
        // Differential horizontal area to a circular opening. Correct
        // the projected area of the west row for its inclined axis.
        const disc = 0.5 * (1 - a / Math.sqrt(a * a + 4 * h * h * radius * radius))
        const along = dx * Math.sin(westAzimuth) + dz * Math.cos(westAzimuth)
        const cosine = Math.max(0.17, Math.cos(tilt) - (Math.sin(tilt) * along) / h)
        const projected = Math.min(0.96, disc * Math.min(2, cosine))
        const pier = (31 * k) ** 2 / (d2 + (31 * k) ** 2)
        const mask = Math.min(0.95, projected + 0.44 * pier)
        const returnAngle = projected * (1 - 0.52 * pier) + 0.16 * pier
        const at = 2 * (i + atlasSide * j)
        data[at] = Math.min(255, data[at] + Math.round(mask * 255))
        data[at + 1] = Math.min(255, data[at + 1] + Math.round(returnAngle * 255))
      }
    }
  }
  return data
}
