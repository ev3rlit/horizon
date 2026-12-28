import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { endianness } from 'node:os'
import type { ProjectEvaluation as Pickup } from '../../../../../packages/engine/src/modeling/project-plan.ts'
import type { ArtifactMesh as Mesh } from '../../../../../packages/engine/src/modeling/artifact.ts'
assert.equal(endianness(), 'LE')
const buffers = ['positions', 'normals', 'indices', 'uvs', 'tangents', 'colors'] as const
function bytes(m: Mesh) {
  return buffers.reduce((n, k) => n + (m[k]?.byteLength ?? 0), 0)
}
function counts({ meshes, instances }: Pick<Pickup['artifact'], 'meshes' | 'instances'>) {
  return {
    meshes: meshes.length,
    placements: instances.length,
    vertices: meshes.reduce((n, m) => n + m.positions.length / 3, 0),
    triangles: meshes.reduce((n, m) => n + m.indices.length / 3, 0),
    placedTriangles: instances.reduce((n, i) => n + i.mesh.indices.length / 3, 0),
    bufferBytes: meshes.reduce((n, m) => n + bytes(m), 0),
  }
}
// Revision numbers are session-local. Preserve the draw order, mesh identity,
// every exported attribute, editing keys and the part-to-control relation.
export function receipt(p: Pickup, section?: string) {
  const all = p.artifact
  const instances = all.instances.filter((i) => !section || p.parts.get(i.id)?.id === section)
  const used = new Set(instances.map((i) => i.mesh))
  const meshes = all.meshes.filter((m) => used.has(m))
  assert.equal(used.size, meshes.length)
  assert.ok(meshes.length)
  const hash = createHash('sha256')
  const record = (data: unknown) => hash.update(JSON.stringify(data) + '\n')
  record(all.losses)
  record(
    instances.map(({ id, part, mesh, matrix, material, tint }) => {
      const binding = p.parts.get(id)!
      return [
        id,
        part,
        meshes.indexOf(mesh),
        matrix,
        material,
        tint,
        binding.id,
        binding.title,
        binding.inputs,
      ]
    }),
  )
  for (const m of meshes) {
    record([m.id, m.vertices, m.faces, m.faceRoles, m.charts])
    for (const k of buffers) {
      const b = m[k]
      record([k, b?.constructor.name, b?.byteLength])
      if (b) hash.update(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
    }
  }
  return { ...counts({ meshes, instances }), sha256: hash.digest('hex') }
}
