import { freeze } from '../declarations.js'
import type { XYZ } from './schema.js'
import type { CornerUV, ElementKey, Solid, SolidFace } from './solid.js'
import { invalidShape } from './topology.js'
import { validateSolid } from './quality.js'

type Samples = Readonly<{
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  uvs?: ArrayLike<number>
  normals?: ArrayLike<number>
}>
/** Build a closed solid from a ring generator's explicit section and sector labels.
 * Only matching labels join seam vertices. Duplicate samples must agree exactly in position. */
export function ringSolid(
  id: string,
  samples: Samples,
  labels: readonly (readonly [string, string])[],
  options?: { smooth?: boolean },
): Solid {
  const { positions, indices, uvs } = samples
  const normals = options?.smooth ? samples.normals : undefined
  if (options?.smooth && normals?.length !== positions.length) invalidShape('cornerData', ['normals'])
  if (
    positions.length !== labels.length * 3 ||
    !uvs ||
    uvs.length !== labels.length * 2 ||
    indices.length % 3
  )
    invalidShape('ringSamples')
  const vertices: XYZ[] = [],
    vertexKeys: ElementKey[] = [],
    faces: SolidFace[] = []
  const known = new Map<string, number>()
  const shared = labels.map(([ring, sector], i) => {
    const point: XYZ = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    const key = [id, 'vertex', ring, sector]
    const name = JSON.stringify(key)
    const prior = known.get(name)
    if (prior !== undefined) {
      if (point.some((n, j) => vertices[prior][j] !== n)) invalidShape('ringSeam', ['labels', i])
      return prior
    }
    const k = vertices.push(point) - 1
    vertexKeys.push(key)
    known.set(name, k)
    return k
  })
  for (let i = 0; i < indices.length; i += 3) {
    const source = [indices[i], indices[i + 1], indices[i + 2]]
    if (source.some((k) => !Number.isInteger(k) || k < 0 || k >= shared.length))
      invalidShape('index', ['indices', i])
    const loop = source.map((k) => shared[k])
    const uv = source.map((k): CornerUV => [uvs[k * 2], uvs[k * 2 + 1]])
    const cornerNormals =
      normals && source.map((k): XYZ => [normals[k * 3], normals[k * 3 + 1], normals[k * 3 + 2]])
    faces.push({
      key: [id, 'face', ...loop.map((k) => vertexKeys[k])],
      vertices: loop,
      uv,
      ...(cornerNormals && { cornerNormals }),
    })
  }
  const solid = { vertices, vertexKeys, faces }
  validateSolid(solid)
  return freeze(solid)
}
