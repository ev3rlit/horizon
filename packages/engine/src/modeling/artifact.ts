import { walkData } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { determinant, type Affine } from './compile.js'
import type { EvaluatedModel } from './evaluate.js'
import { validateSolid } from './quality.js'
import { linearRGB } from './rgb.js'
import type { ElementKey, Solid, SolidFace, SolidPart } from './solid.js'
import { faceNormal, invalidShape, vertexKey } from './topology.js'

/** A single material region. Each display vertex names its original editing vertex.
 * Triangle keys are in index-list order, before any LOD simplification. */
export type ArtifactMesh = Readonly<{
  id: string
  positions: Float32Array
  normals: Float32Array
  uvs?: Float32Array
  colors?: Float32Array
  tangents?: Float32Array
  indices: Uint32Array
  vertices: readonly ElementKey[]
  faces: readonly ElementKey[]
  /** Optional per-triangle roles in the same order as the face keys. */
  faceRoles?: readonly (string | null)[]
  /** Original parametric coordinates of each triangle, independent of texture coordinates. */
  charts?: readonly (NonNullable<SolidFace['chart']> | null)[]
}>
export type ArtifactInstance = Readonly<{
  id: string
  part: string
  mesh: ArtifactMesh
  matrix: Affine
  tint: readonly [number, number, number, number]
  material?: string
}>
export type ModelArtifact = Readonly<{
  revision: number
  /** The actual sampled tick and the evaluation that supplied its binding, independent of display revision. */
  pose?: Readonly<{ tick: number; owner: number; editRevision: number }>
  meshes: readonly ArtifactMesh[]
  instances: readonly ArtifactInstance[]
  losses: readonly string[]
}>

const displayIds = new WeakMap<EvaluatedModel, number>()
let nextDisplayId = 0

/** A process-local display namespace for an accepted evaluation. Two independent openings
 * may have identical document IDs and revision numbers. Never persist this number as a source key. */
export function modelDisplayId(model: EvaluatedModel): number {
  let id = displayIds.get(model)
  if (id === undefined) {
    if (!Number.isSafeInteger(nextDisplayId + 1)) invalidShape('revision', ['display'])
    id = ++nextDisplayId
    displayIds.set(model, id)
  }
  return id
}

export type ModelHit = Readonly<{
  revision: number
  instance: string
  triangle: number
  level?: number
}>

function triangulate(id: string, solid: Solid, group: readonly SolidFace[]): ArtifactMesh {
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    indices: number[] = []
  const faces: ElementKey[] = [],
    vertices: ElementKey[] = []
  const roles = group.some((f) => f.role !== undefined) ? ([] as (string | null)[]) : undefined
  const charts = group.some((f) => f.chart)
    ? ([] as (NonNullable<SolidFace['chart']> | null)[])
    : undefined
  for (const face of group) {
    const start = vertices.length
    const normal = faceNormal(solid, face)
    face.vertices.forEach((vertex, i) => {
      positions.push(...solid.vertices[vertex])
      normals.push(...(face.cornerNormals?.[i] ?? normal))
      uvs.push(...face.uv[i])
      vertices.push(vertexKey(solid, vertex))
      if (i >= 2) {
        indices.push(start, start + i - 1, start + i)
        faces.push(face.key)
        roles?.push(face.role ?? null)
        const chart = face.chart
        charts?.push(
          chart
            ? {
                ...chart,
                parameters: [chart.parameters[0], chart.parameters[i - 1], chart.parameters[i]],
              }
            : null,
        )
      }
    })
  }
  const narrow = (data: number[]) => {
    const result = Float32Array.from(data)
    if (!result.every(Number.isFinite)) invalidShape('precision', [id])
    return result
  }
  return {
    id,
    positions: narrow(positions),
    normals: narrow(normals),
    uvs: narrow(uvs),
    indices: Uint32Array.from(indices),
    vertices,
    faces,
    ...(roles && { faceRoles: roles }),
    ...(charts && { charts }),
  }
}

/** Build local indexed triangles from convex faces, sharing identical solid references.
 * Keep the returned buffers and selection map together for this display revision. */
export function materializeModel(parts: readonly SolidPart[], revision: number): Result<ModelArtifact> {
  return buildArtifact(parts, revision)
}

type Groups = Map<string | undefined, ArtifactMesh>
type MeshPass = { previous: WeakMap<Solid, Groups>; next: WeakMap<Solid, Groups>; created: string[] }

/** Reuse immutable prototype buffers across consecutive revisions of one document.
 * Treat published typed arrays as borrowed, read-only display data. */
export function openModelMaterializer() {
  let previous = new WeakMap<Solid, Groups>()
  return (parts: readonly SolidPart[], revision: number) => {
    const pass: MeshPass = { previous, next: new WeakMap(), created: [] }
    const result = buildArtifact(parts, revision, pass)
    if (result.ok) previous = pass.next
    return { result, created: pass.created }
  }
}
function buildArtifact(
  parts: readonly SolidPart[],
  revision: number,
  pass?: MeshPass,
): Result<ModelArtifact> {
  return attempt(
    () => {
      if (!Number.isSafeInteger(revision) || revision < 0) invalidShape('revision', ['revision'])
      const shared = new Map<Solid, Map<string | undefined, ArtifactMesh>>()
      const meshes: ArtifactMesh[] = [],
        instances: ArtifactInstance[] = []
      const seen = new Set<string>()
      for (const [i, { id, solid, matrix, color }] of parts.entries()) {
        if (!id || seen.has(id)) invalidShape('duplicateId', [i, 'id'])
        seen.add(id)
        if (!/^#[\da-f]{6}$/i.test(color)) invalidShape('color', [i, 'color'])
        const det = determinant(matrix)
        if (matrix.length !== 12 || !matrix.every(Number.isFinite) || !Number.isFinite(det) || !det)
          invalidShape('transform', [i, 'matrix'])
        let groups = shared.get(solid)
        if (!groups && pass) {
          const prior = pass.previous.get(solid)
          if (prior && [...prior.values()].every((m, i) => m.id === 'mesh' + (meshes.length + i))) {
            groups = prior
            meshes.push(...prior.values())
            shared.set(solid, groups)
            pass.next.set(solid, groups)
          }
        }
        if (!groups) {
          validateSolid(solid, 'surface')
          groups = new Map()
          const materials = new Map<string | undefined, SolidFace[]>()
          for (const face of solid.faces) {
            let group = materials.get(face.material)
            if (!group) materials.set(face.material, (group = []))
            group.push(face)
          }
          for (const [material, group] of materials) {
            const mesh = triangulate('mesh' + meshes.length, solid, group)
            meshes.push(mesh)
            pass?.created.push(mesh.id)
            groups.set(material, mesh)
          }
          shared.set(solid, groups)
          if (pass && Object.isFrozen(solid)) {
            let immutable = true
            walkData(solid, {
              nodes: Number.MAX_SAFE_INTEGER,
              checked(v) {
                if (!Object.isFrozen(v)) immutable = false
              },
            })
            if (immutable) pass.next.set(solid, groups)
          }
        }
        const tint = [...linearRGB(color), 1] as const
        for (const [material, mesh] of groups)
          instances.push({
            id: 'draw' + instances.length,
            part: id,
            mesh,
            matrix: [...matrix],
            tint,
            material,
          })
      }
      return { revision, meshes, instances, losses: [] }
    },
    'validation',
    'model.materialize',
  )
}

/** Resolve a full-detail triangle on the display revision that produced it.
 * Other levels must be picked again on the full mesh before editing. */
export function pickModelFace(
  artifact: ModelArtifact,
  hit: ModelHit,
): Result<
  Readonly<{
    part: string
    face: ElementKey
    role?: string
    material?: string
  }>
> {
  return attempt(
    () => {
      if (hit.revision !== artifact.revision) invalidShape('staleDisplay', ['revision'])
      if ((hit.level ?? 0) !== 0) invalidShape('selectionLevel', ['level'])
      const item = artifact.instances.find((item) => item.id === hit.instance)
      if (!item) invalidShape('selectionOwner', ['instance'])
      if (!Number.isSafeInteger(hit.triangle) || !item.mesh.faces[hit.triangle])
        invalidShape('missing', ['triangle'])
      const role = item.mesh.faceRoles?.[hit.triangle]
      return {
        part: item.part,
        face: item.mesh.faces[hit.triangle],
        material: item.material,
        ...(role && { role }),
      }
    },
    'validation',
    'model.pick',
  )
}
