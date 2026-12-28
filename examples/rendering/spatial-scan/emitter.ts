import { extrudeMesh, mergeMeshes, type Mesh, type Point2 } from '@everlight/rendering/host'

// Rebuild after shearing. The cross product weights each triangle by its area.
// Extrusion already splits the skin, bevel and return at their hard edges.
function plateNormals({ positions: p, indices, normals }: Mesh) {
  normals.fill(0)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3
    const x = p[b] - p[a],
      y = p[b + 1] - p[a + 1],
      z = p[b + 2] - p[a + 2]
    const u = p[c] - p[a],
      v = p[c + 1] - p[a + 1],
      w = p[c + 2] - p[a + 2]
    for (const j of [a, b, c]) {
      normals[j] += y * w - z * v
      normals[j + 1] += z * u - x * w
      normals[j + 2] += x * v - y * u
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2])
    if (!length) throw Error('Degenerate emitter plate')
    for (let j = 0; j < 3; j++) normals[i + j] /= length
  }
}

// Plate outlines use shoulder width and distance from shoulder to tip as axes.
// Splitting the fold keeps the plate faces planar. The extrusion supplies a
// continuous chamfer and a closed return even when seen from a grazing angle.
export function emitterShell(side: -1 | 1): Mesh {
  const parts: { mesh: Mesh }[] = []
  const width = side < 0 ? 3.83 : 3.12
  for (const end of [-1, 1]) {
    const span = end > 0 ? (side < 0 ? 11.68 : 8.52) : side < 0 ? 10.15 : 10.45
    const tilt = side * 0.145
    const fold = 0.69
    const ridge = (y: number) => fold * (1 - y)
    function plate(points: Point2[], finish: number, height: number, bevel: number, outer = false) {
      const outline = points.map(([x, y]): Point2 => [x * width, y * span])
      const thickness = finish === 0 ? 1.16 : 0.31
      const mesh = extrudeMesh('facet' + parts.length, {
        points: outline,
        length: thickness,
        bevel,
        crease: 0.17,
      })
      const { positions, normals, indices, uvs } = mesh
      if (!uvs) throw Error('Extruded plates need face coordinates')
      const slopeX = -0.42 - (outer ? 0.72 : 0)
      const slopeY = (-2.08 - (outer ? 0.72 * width * fold : 0)) / span
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i],
          y = positions[i + 1],
          z = positions[i + 2]
        const offset = outer ? 0.72 * width * fold : 0
        positions[i] = side * (0.076 + x)
        positions[i + 1] = 15.94 + tilt * x + end * y
        positions[i + 2] = 2.28 + offset + slopeX * x + slopeY * y + height + z - thickness * 0.5
        const nz = normals[i + 2]
        uvs.set([Math.abs(nz) > 0.99 ? 0 : Math.abs(nz) > 0.01 ? 1 : -1, finish], (i / 3) * 2)
      }
      if (side * end < 0)
        for (let i = 0; i < indices.length; i += 3) {
          const first = indices[i]
          indices[i] = indices[i + 1]
          indices[i + 1] = first
        }
      plateNormals(mesh)
      parts.push({ mesh })
    }
    // Recessed core, two main skins and a raised guard down each side of the slit.
    plate(
      [
        [0, 0],
        [fold, 0],
        [0, 1],
      ],
      0,
      -0.156,
      0.028,
    )
    plate(
      [
        [fold, 0],
        [0.951, 0],
        [0, 1],
      ],
      0,
      -0.156,
      0.019,
      true,
    )
    plate(
      [
        [0.018, 0.004],
        [0.673, 0.004],
        [0.009, 0.965],
      ],
      1,
      0,
      0.042,
    )
    plate(
      [
        [0.001, 0.006],
        [0.016, 0.006],
        [0.009, 0.782],
        [0.001, 0.835],
      ],
      2,
      0.02,
      0.009,
    )
    // The long diagonal joint steps over the underlying plate. The exposed
    // dark return is visible through the gap at each interrupted shoulder.
    const cut = end > 0 ? (side < 0 ? 0.303 : 0.27) : 0.394
    plate(
      [
        [ridge(0.012), 0.012],
        [1.006, 0.012],
        [1 - cut, cut],
        [ridge(cut + 0.106), cut + 0.106],
      ],
      3,
      0.045,
      0.052,
      true,
    )
    plate(
      [
        [ridge(cut + 0.131), cut + 0.131],
        [1 - cut - 0.027, cut + 0.027],
        [0.054, 0.946],
        [ridge(0.946), 0.946],
      ],
      3,
      0.115,
      0.014,
      true,
    )
    plate(
      [
        [0.626, 0.014],
        [0.681, 0.014],
        [ridge(cut + 0.071) - 0.006, cut + 0.071],
        [ridge(cut + 0.018) - 0.058, cut + 0.018],
      ],
      2,
      0.057,
      0.024,
    )
    plate(
      [
        [0.182, 0.017],
        [0.591, 0.017],
        [0.482, 0.084],
        [0.223, 0.059],
      ],
      1,
      0.024,
      0.009,
    )
    plate(
      [
        [0.081, 0.728],
        [ridge(0.505) - 0.005, 0.505],
        [0.017, 0.932],
      ],
      2,
      0.021,
      0.007,
    )
    // Split cladding and fine wear strips are real geometry. All of them cast.
    for (let i = 0; i < 4; i++) {
      const y = 0.04 + i * 0.023
      plate(
        [
          [ridge(y) + 0.04, y],
          [ridge(y) + 0.12, y],
          [ridge(y + 0.005) + 0.1, y + 0.005],
          [ridge(y + 0.005) + 0.04, y + 0.005],
        ],
        0,
        0.072,
        0.003,
        true,
      )
    }
  }
  return mergeMeshes(side < 0 ? 'west' : 'east', parts)
}
