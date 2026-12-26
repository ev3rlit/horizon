import { attempt, type Result } from '../result.js'
import { materializeModel, type ArtifactMesh, type ModelArtifact } from './artifact.js'
import type { SolidFace, SolidPart } from './solid.js'
import { checked, fail } from './source.js'
import { faceNormal } from './topology.js'
import { triangles } from './deform-sculpt.js'

type Tangents = (mesh: Pick<ArtifactMesh, 'positions' | 'normals' | 'uvs' | 'indices'>) => Float32Array
type Preview = Readonly<{
  artifact: ModelArtifact
  update(part: SolidPart, revision: number): Result<Preview>
}>

// Editing triangles have independent display corners. Only the selected rows must enter the
// renderer's tangent builder, even at a UV seam or across material regions.
function patch(
  mesh: ArtifactMesh,
  part: SolidPart,
  changed: Map<string, SolidFace>,
  derive: Tangents,
): ArtifactMesh {
  const rows: number[] = []
  const p: number[] = [],
    uv: number[] = [],
    n: number[] = []
  mesh.faces.forEach((key, i) => {
    const face = changed.get(JSON.stringify(key))
    if (!face) return
    const normal = faceNormal(part.solid, face)
    for (const [c, v] of face.vertices.entries()) {
      rows.push(mesh.indices[i * 3 + c])
      p.push(...part.solid.vertices[v])
      n.push(...normal)
      uv.push(...face.uv[c])
    }
  })
  if (!rows.length) return mesh
  const subset = {
    positions: Float32Array.from(p),
    normals: Float32Array.from(n),
    uvs: Float32Array.from(uv),
    indices: Uint32Array.from(rows, (_, i) => i),
  }
  if (!subset.positions.every(Number.isFinite)) fail('precision', [part.id])
  const next = derive(subset)
  if (next.length !== rows.length * 4 || !next.every(Number.isFinite)) fail('tangents', [part.id])
  const positions = mesh.positions.slice(),
    normals = mesh.normals.slice(),
    tangents = mesh.tangents!.slice()
  rows.forEach((row, i) => {
    positions.set(subset.positions.subarray(3 * i, 3 * i + 3), 3 * row)
    normals.set(subset.normals.subarray(3 * i, 3 * i + 3), 3 * row)
    tangents.set(next.subarray(4 * i, 4 * i + 4), 4 * row)
  })
  return { ...mesh, positions, normals, tangents }
}

/** Prepare an isolated preview using the host's tangent builder. Each update must directly
 * follow the captured editable shape and leaves readers of the previous display untouched. */
export function openSculptPreview(
  initial: SolidPart,
  revision: number,
  derive: Tangents,
): Result<Preview> {
  function snapshot(part: SolidPart, artifact: ModelArtifact): Preview {
    return {
      artifact,
      update(next, revision) {
        return attempt(
          () => {
            const edit = next.deformation?.sculpt
            if (
              !edit ||
              edit.owner !== part.id ||
              edit.original !== part.solid ||
              next.deformation?.skin ||
              next.solid.faces !== part.solid.faces ||
              next.color !== part.color ||
              next.matrix !== part.matrix
            )
              fail('stale', ['input'])
            if (!Number.isSafeInteger(revision) || revision <= artifact.revision)
              fail('stale', ['revision'])
            const keys = new Set(edit.changedFaces.map((k) => JSON.stringify(k)))
            const changed = new Map<string, SolidFace>()
            for (const face of next.solid.faces) {
              const key = JSON.stringify(face.key)
              if (keys.has(key)) changed.set(key, face)
            }
            const updated = new Map(artifact.meshes.map((m) => [m, patch(m, next, changed, derive)]))
            return snapshot(next, {
              ...artifact,
              revision,
              meshes: Array.from(updated.values()),
              instances: artifact.instances.map((item) => ({
                ...item,
                part: next.id,
                mesh: updated.get(item.mesh)!,
              })),
            })
          },
          'validation',
          'model.sculpt',
        )
      },
    }
  }
  return attempt(
    () => {
      if (initial.deformation?.skin) fail('bound', ['input'])
      triangles(initial.solid)
      const artifact = checked(materializeModel([initial], revision))
      const meshes = new Map(artifact.meshes.map((m) => [m, { ...m, tangents: derive(m) }]))
      return snapshot(initial, {
        ...artifact,
        meshes: Array.from(meshes.values()),
        instances: artifact.instances.map((item) => ({ ...item, mesh: meshes.get(item.mesh)! })),
      })
    },
    'validation',
    'model.sculpt',
  )
}
