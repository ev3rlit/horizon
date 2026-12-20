import { noise } from './deposits'
import { gauge, returnPath } from './tyre'

// Broken evaporite just under the windblown powder. Several sharp crests
// share a lee slope and a bed. Keep only triangles above the local surface.
export function saltCrust(vertices: number[], indices: number[]) {
  const fields = [
    [-4.3, 11.98, 8.1, 0.59, 0.067, 0.128],
    [5.4, 9.9, 3.94, 0.32, -0.026, 0.071],
    [-1.39, 19.86, 11.41, 0.628, -0.18, 0.065],
    [-4.72, 30.51, 9.43, 1.04, 0.071, 0.159],
    [12.2, 35.32, 10.6, 0.53, 0.17, 0.097],
    [19.17, 41.23, 6.29, 0.37, -0.085, 0.111],
    [-10.91, 49.32, 9.14, 0.78, 0.061, 0.098],
    [21.33, 55.59, 11.14, 0.89, -0.045, 0.19],
    [-14.3, 6.2, 11.7, 1.24, -0.15, 0.118],
    [7.2, -4.24, 14.43, 0.755, 0.113, 0.118],
  ]
  ridges(vertices, indices, fields, 0.036, 0.029)
}

// Long tongues of sifted salt break up in the lee of the west array.
// Use a wider lattice than at the camp and stretch the sheltered side.
export function westCrust(vertices: number[], indices: number[]) {
  const fields = [
    [-259.18, 432.1, 10.7, 0.92, -0.189, 0.181],
    [-251.7, 436.23, 6.72, 0.69, 0.157, 0.125],
    [-239.28, 431.7, 7.26, 0.85, 0.194, 0.164],
    [-255.79, 451.22, 17.93, 1.57, 0.031, 0.329],
    [-274.2, 468.62, 12.7, 1.79, 0.32, 0.52],
  ]
  for (let j = 0; j < 47; j++) {
    const z = 374 + j * 8.54
    const x = -263 - 0.334 * (z - 416) + 147 * (noise(j * 2.16, 39.48) - 0.5)
    const length = 5.42 + noise(j * 0.471, 2.16) * 19.73
    const width = 0.72 + noise(j * 1.155, 3.82) * 1.57
    const wind = 0.43 * (noise(j * 3.6, 4.69) - 0.55)
    const height = 0.113 + 0.31 * noise(j * 2.47, 21.46)
    fields.push([x, z, length, width, wind, height])
  }
  ridges(vertices, indices, fields, 0.117, 0.083)
}
function ridges(
  vertices: number[],
  indices: number[],
  fields: number[][],
  dxStep: number,
  dzStep: number,
) {
  for (const [cx, cz, length, width, wind, height] of fields) {
    const nx = Math.ceil(length / dxStep),
      nz = Math.ceil((width * 2.4) / dzStep)
    const sx = length / nx,
      sz = (width * 2.4) / nz,
      stride = nx + 1
    const grid = new Float32Array(stride * (nz + 1))
    const slots = new Int32Array(grid.length).fill(-1)
    const x0 = cx - 0.5 * length,
      z0 = cz - width * 1.2 - wind * 0.5 * length
    for (let i = 1; i < nx; i++) {
      const x = x0 + i * sx
      const flow = noise(x * 0.33, cz * 0.614)
      const wave = noise(x * 1.29 + flow, cz * 1.8)
      const ridge = width * (0.747 * (flow - 0.5) + 0.49 * (wave - 0.5))
      for (let j = 1; j < nz; j++) {
        const z = z0 + j * sz + wind * i * sx
        const road = Math.abs(returnPath(x, z))
        if ((x < 7 || z < 20) && Math.abs(road - gauge) < 0.38) continue
        const broken = noise(x * 3.72 + z * 0.17, z * 6.18 + x * 0.25)
        const lip = noise(x * 12.6, z * 18.19)
        const scuff = noise(x * 27.29, z * 31.84)
        const edge = (j * sz - 1.2 * width - ridge) / width + 0.23 * (broken - 0.5)
        const tail = Math.max(0, 1 - Math.abs(edge) * (edge > 0 ? 1.9 : 1.37))
        const mass =
          0.23 * flow + 0.32 * wave + 0.45 * broken + 0.19 * (lip - 0.5) + 0.14 * (scuff - 0.5)
        const pack = Math.max(0, Math.min(1, (mass - 0.36) * 2.71))
        const end = Math.min(1, (7 * i) / nx, (7 * (nx - i)) / nx)
        const scour = 0.19 + 0.81 * Math.min(1, Math.max(0, (noise(x * 0.562, z * 0.133) - 0.27) * 2.98))
        grid[j * stride + i] = end * height * tail ** 1.47 * pack ** 1.51 * scour
      }
    }
    function vertex(k: number) {
      if (slots[k] >= 0) return slots[k]
      const i = k % stride,
        j = Math.floor(k / stride)
      const dz = ((grid[k - stride] ?? 0) - (grid[k + stride] ?? 0)) / (2 * sz)
      const dx = ((grid[k - 1] ?? 0) - (grid[k + 1] ?? 0)) / (2 * sx) - wind * dz
      const len = Math.hypot(dx, dz, 1)
      slots[k] = vertices.length / 7
      vertices.push(
        x0 + i * sx,
        grid[k] - 0.008,
        z0 + j * sz + wind * i * sx,
        dx / len,
        1 / len,
        dz / len,
        98,
      )
      return slots[k]
    }
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const a = j * stride + i,
          b = a + stride
        if (Math.max(grid[a], grid[a + 1], grid[b], grid[b + 1]) <= 0.006) continue
        indices.push(vertex(a), vertex(b), vertex(a + 1), vertex(b), vertex(b + 1), vertex(a + 1))
      }
  }
}
