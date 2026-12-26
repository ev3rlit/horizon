import {
  projectModelSurface,
  type CornerUV,
  type Solid,
  type XYZ,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'
import { styledCrate } from './corridor.js'

// Repack the four surviving corners on their own low-resolution UV island.
// A direct lookup at the low UV would sample a different place on the high lid.
export function coverChart(high: Solid) {
  const cap = high.faces.find((f) => f.role === 'cover' && f.material === 'paint')
  if (!cap || cap.vertices.length !== 4) throw Error('Missing cover')
  const low: Solid = {
    vertices: cap.vertices.map((k) => high.vertices[k]),
    faces: [
      {
        key: ['lid'],
        material: 'paint',
        vertices: [0, 1, 2, 3],
        uv: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
      },
    ],
  }
  const source = {
    key: cap.key,
    mask: cap.uv.map(([u]) => u),
    normals: cap.uv.map(([u, v]): XYZ => [0.1 * (u - 0.5), 0.1 * (v - 0.5), 1]),
  }
  return { low, face: low.faces[0].key, source }
}

/** Bake an isolated panel chart as linear tangent normals and a coating mask. */
export function bakeCover(width = 32, height = 16) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 1048576
  )
    throw Error('Invalid panel texture size')
  const high = styledCrate().parts[0].solid
  const { low, face, source } = coverChart(high)
  const samples = Array.from({ length: width * height }, (_, i): CornerUV => [
    ((i % width) + 0.5) / width,
    (Math.floor(i / width) + 0.5) / height,
  ])
  const result = projectModelSurface(low, high, { face, sources: [source], samples, distance: 0.05 })
  if (!result.ok) throw new EngineFault(result.error)
  const rgba = new Float32Array(samples.length * 4)
  result.value.hits.forEach((hit, i) => {
    if (!hit || hit.mask === undefined) throw Error('Incomplete panel texture')
    rgba.set([...hit.normal, hit.mask], 4 * i)
  })
  return { width, height, rgba, coverage: result.value.count, source: source.key }
}
