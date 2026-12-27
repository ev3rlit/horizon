import { affine, directions, reject, type Vector } from '../geometry/index.js'
import type { ArtifactInstance, ArtifactMesh, ModelArtifact } from '../modeling/artifact.js'
import { attempt, type Result } from '../result.js'
import { transform } from '../spatial/index.js'
import type { Shape } from './geometry-mesh.js'
import type { Placement } from './geometry.js'

// A render vertex has exactly one index for all its attributes. Split only
// corners which differ, carrying the original editing address across a seam.
function display(shape: Shape, id: string): ArtifactMesh {
  const g = shape.normals ? shape : directions(shape)
  const vertices: string[][] = [],
    positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    tangents: number[] = []
  const ids = new Map<string, number>()
  if (!g.corners.length || g.corners.length !== g.faceKeys.length * 3) reject('geometry.count')
  const indices = Uint32Array.from(g.corners, (_, i) => {
    const w = g.winding[Math.floor(i / 3)]
    if (w !== 1 && w !== -1) reject('geometry.winding', i)
    const c = w < 0 && i % 3 !== 0 ? (i % 3 === 1 ? i + 1 : i - 1) : i
    const point = g.corners[c],
      normal = g.normals![c],
      uv = g.uv?.[c],
      tangent = g.tangents?.[c]
    const key = [point, ...normal, ...(uv ?? []), ...(tangent ?? [])].join(',')
    let index = ids.get(key)
    if (index === undefined) {
      index = vertices.push([g.key, 'point', g.pointKeys[point]]) - 1
      ids.set(key, index)
      positions.push(...g.positions[point])
      normals.push(...normal)
      if (uv) uvs.push(...uv)
      if (tangent) tangents.push(...tangent)
    }
    return index
  })
  const buffer = (numbers: number[]) => {
    const data = new Float32Array(numbers)
    if (!data.every(Number.isFinite)) reject('geometry.float32')
    return data
  }
  return {
    id,
    positions: buffer(positions),
    normals: buffer(normals),
    indices,
    ...(g.uv && { uvs: buffer(uvs) }),
    ...(g.tangents && { tangents: buffer(tangents) }),
    vertices,
    faces: g.faceKeys.map((key) => [g.key, 'face', key]),
  }
}

function matrix(m: Vector): ArtifactInstance['matrix'] {
  affine(m)
  return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12], m[13], m[14]]
}
type Part = Shape | Placement
/** Convert evaluated shapes or placements to a renderer-ready model snapshot.
 * Placements from instances() share one buffer set. Coordinates are in metres. */
export function materialize(value: Part | readonly Part[], revision = 0): Result<ModelArtifact> {
  return attempt(
    () => {
      if (!Number.isSafeInteger(revision) || revision < 0) reject('geometry.revision')
      const prototypes = new Map<Shape, ArtifactMesh>()
      const parts: readonly Part[] = Array.isArray(value) ? value : [value as Part]
      const instances = parts.map((item, i): ArtifactInstance => {
        const { shape, matrix: m } =
          'shape' in item ? item : { shape: item, matrix: transform.identity() }
        let mesh = prototypes.get(shape)
        if (!mesh) {
          mesh = display(shape, 'shape' + prototypes.size)
          prototypes.set(shape, mesh)
        }
        const id = 'item' + i
        return {
          id,
          part: id,
          mesh,
          matrix: matrix(m),
          tint: [1, 1, 1, 1],
          ...(shape.material && { material: shape.material }),
        }
      })
      return { revision, meshes: [...prototypes.values()], instances, losses: [] }
    },
    'runtime',
    'geometry.materialize',
  )
}
