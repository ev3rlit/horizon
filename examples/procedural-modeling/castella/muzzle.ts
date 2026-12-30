import { deriveTangents, type Mesh, type RenderWorld } from '@everlight/rendering/host'
import { curve } from 'everlight-engine/curves'
import { cross, unit } from 'everlight-engine/geometry'
import * as modeling from 'everlight-engine/modeling'

// Both sweeps run from the nose towards the nape. Recover each elliptical
// section in metres, including at preview density with no exact quarter sample.
function sweep(mesh: Mesh, plane: number) {
  const width = mesh.indices[1],
    n = width - 1
  const p = mesh.positions
  const quarter = Math.round(n / 4)
  const section = (row: number) => {
    const i = 3 * row * width
    const radius = (p[i + 1] - p[i + 1 + 3 * quarter]) / Math.sin((2 * Math.PI * quarter) / n)
    return { z: p[i + 2], shape: [p[i], p[i + 1], radius] }
  }
  let row = 0
  while (section(row).z < plane) row++
  const a = section(row - 1),
    b = section(row),
    c = section(row + 1)
  return { ...b, width, row, slope: a.shape.map((x, i) => (c.shape[i] - x) / (c.z - a.z)) }
}

// Replace the two buried caps with a tangent-continuous loft. The border
// between fur and velvet arcs back under the chin on this same surface.
export function joinMuzzle(world: RenderWorld): RenderWorld {
  const skull = world.meshes.find((m) => m.id === 'head_honey')
  const nose = world.meshes.find((m) => m.id === 'head_velvet')
  if (!skull || !nose) return world
  const a = sweep(nose, -0.865),
    b = sweep(skull, -0.737)
  const curves = a.shape.map((y, i) =>
    curve.hermite(
      [
        { x: a.z, y, outSlope: a.slope[i] },
        { x: b.z, y: b.shape[i], inSlope: b.slope[i] },
      ],
      'z',
      'm',
    ),
  )
  const n = b.width - 1,
    strips = Math.ceil(b.row * 0.6)
  const count = a.width * (a.row + 1)
  const positions = new Float32Array(3 * (count + n * strips)),
    normals = new Float32Array(positions.length)
  positions.set(nose.positions.subarray(0, 3 * count))
  normals.set(nose.normals.subarray(0, 3 * count))
  const indices = Array.from(nose.indices.subarray(0, 6 * (a.width - 1) * a.row))
  const head = { ...skull, positions: skull.positions.slice(), normals: skull.normals.slice() }
  let previous = Array.from({ length: a.width - 1 }, (_, i) => count - a.width + i)
  for (let j = 0; j < strips; j++) {
    const ring = Array.from({ length: n }, (_, i) => count + j * n + i)
    indices.push(...modeling.bridgeLoops(previous, ring))
    previous = ring
  }
  for (let k = 0; k <= n; k++) {
    const angle = (2 * Math.PI * (k % n)) / n,
      c = Math.cos(angle),
      s = Math.sin(angle)
    const seam = a.z + (b.z - a.z) * (0.58 + 0.2 * s)
    const sample = (mesh: Pick<Mesh, 'positions' | 'normals'>, i: number, z: number) => {
      const [x, y, r] = curves.map((path) => curve.sample(path, z))
      const [dx, dy, dr] = curves.map((path) => curve.derivative(path, z))
      mesh.positions.set([c * x, y - s * r, z], 3 * i)
      mesh.normals.set(unit(cross([c * dx, dy - s * dr, 1], [-s * x, -c * r, 0])), 3 * i)
    }
    if (k < n)
      for (let j = 0; j < strips; j++)
        sample(
          { positions, normals },
          count + j * n + k,
          seam + ((a.z - seam) * (strips - j - 1)) / strips,
        )
    for (let j = 0; j < b.row; j++) sample(head, j * b.width + k, seam + ((b.z - seam) * j) / b.row)
  }
  const pad = { ...nose, positions, normals, indices: Uint32Array.from(indices), uvs: undefined }
  head.tangents = deriveTangents(head)
  pad.tangents = deriveTangents(pad)
  return { ...world, meshes: world.meshes.map((m) => (m === skull ? head : m === nose ? pad : m)) }
}
