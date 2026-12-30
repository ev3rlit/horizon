/** Shared fingerprint of the actual intersected surfaces. No device handles or BVH order. */
import { binaryKey, assetIdentity, byteOrder } from '../identity'
import type { RenderWorld } from '../types'
import { cuts } from './displace'

export function inspectCut(world: RenderWorld) {
  const used = new Map<string, number>()
  for (const i of world.instances) used.set(i.mesh, (used.get(i.mesh) ?? 0) + 1)
  let vertices = 0,
    triangles = 0,
    instancedVertices = 0,
    instancedTriangles = 0
  const meshes = world.meshes
    .filter((m) => used.has(m.id))
    .sort((a, b) => byteOrder(a.id, b.id))
    .map((m) => {
      const cut = cuts.get(m)
      const instances = used.get(m.id)!
      vertices += m.positions.length / 3
      triangles += m.indices.length / 3
      instancedVertices += instances * (m.positions.length / 3)
      instancedTriangles += instances * (m.indices.length / 3)
      return {
        id: m.id,
        positions: assetIdentity(m.positions),
        normals: assetIdentity(m.normals),
        indices: assetIdentity(m.indices),
        uvs: m.uvs && assetIdentity(m.uvs),
        rest: cut && {
          positions: assetIdentity(cut.positions),
          normals: assetIdentity(cut.normals),
          parents: assetIdentity(cut.parents),
          borders: cut.borders,
        },
      }
    })
  const signature = binaryKey('geometry', { meshes, instances: world.instances })
  return { signature, vertices, triangles, instancedVertices, instancedTriangles }
}
