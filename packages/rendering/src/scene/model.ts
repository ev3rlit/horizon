import {
  attempt,
  err,
  type Affine,
  type ArtifactInstance,
  type ArtifactMesh,
  type ModelArtifact,
  type Result,
} from '../engine'
import { asFault, fault } from '../ir/fault'
import { bakeLinear, readGltf, type GltfOptions, type PrimitiveSource } from './gltf'
import { compose, decompose } from './math'
import { deriveTangents } from './meshes'
import { validateWorld } from './validate'
import type { Mesh, RenderWorld, Surface, TextureData } from './types'

export type ModelWorldOptions = Readonly<{
  id?: string
  /** Immutable texture table resolved by paint in this revision. */
  textures?: readonly TextureData[]
  /** Reuse unchanged mesh objects within a single display session. */
  reuse?: WeakMap<ArtifactMesh, Mesh>
  /** Choose the program and surface parameters for one material region. */
  paint?: (item: ArtifactInstance) => Omit<Surface, 'id'>
}>

/** Share local triangles for rigid, scaled and mirrored placements. Bake only the linear
 * part of a shear. Instance ids and triangle order still index the artifact's face map. */
export function modelWorld(artifact: ModelArtifact, options: ModelWorldOptions = {}): RenderWorld {
  const meshes = new Map<string, Mesh>()
  const surfaces: Surface[] = []
  const instances = artifact.instances.map((item) => {
    const { id, matrix: m, mesh } = item
    const matrix = [...m.slice(0, 3), 0, ...m.slice(3, 6), 0, ...m.slice(6, 9), 0, ...m.slice(9), 1]
    const pose = decompose(matrix)
    const name = pose ? mesh.id : mesh.id + '@' + id
    // Shear is baked into the mesh. A different linear transform requires different vertices.
    const cached = pose && options.reuse?.get(mesh)
    if (cached && cached.id === name) meshes.set(name, cached)
    if (!meshes.has(name)) {
      const { positions, normals, uvs, colors, indices } = mesh
      const data = {
        id: name,
        positions,
        normals,
        uvs,
        colors,
        indices,
        tangents: mesh.tangents ?? deriveTangents(mesh),
      }
      if (pose) options.reuse?.set(mesh, data)
      meshes.set(name, pose ? data : bakeLinear(data, matrix, name))
    }
    const surface = 'paint/' + id
    surfaces.push({
      baseColor: item.tint,
      ...(options.paint?.(item) ?? { program: 'standard' }),
      id: surface,
    })
    return { id, mesh: name, surface, ...(pose ?? { position: [m[9], m[10], m[11]] as const }) }
  })
  return validateWorld({
    id: options.id ?? 'model',
    revision: artifact.revision,
    meshes: [...meshes.values()],
    textures: options.textures ?? [],
    surfaces,
    instances,
    lights: [],
    environment: {},
  })
}

export type ImportedModel = Readonly<{
  /** Use this world to retain glTF materials, textures and lights. */
  world: RenderWorld
  /** A geometry snapshot for inspection. Its keys start at the imported asset version. */
  artifact: ModelArtifact
}>

/** Import glTF or GLB with the source index of every corner. Selection addresses triangles
 * of this asset version only. No polygon structure or earlier edit history is inferred. */
export async function loadModelGltf(
  data: ArrayBuffer | Uint8Array | string,
  options: GltfOptions & Readonly<{ revision: number }>,
): Promise<Result<ImportedModel>> {
  const { revision, prefix = 'gltf' } = options
  if (!Number.isSafeInteger(revision) || revision < 0)
    return err(fault('revision', ['revision'], 'Expected an asset revision.').data)
  const sources = new Map<string, PrimitiveSource>()
  let loaded
  try {
    loaded = await readGltf(data, options, sources)
  } catch (error) {
    return err(asFault(error, 'gltf').data)
  }
  const { notes, ...parts } = loaded
  return attempt(
    () => {
      const world = validateWorld({
        ...parts,
        id: prefix,
        revision,
        environment: {},
        instances: parts.instances.map((item, i) => ({ ...item, id: 'draw' + i })),
      })
      const meshes = new Map<string, ArtifactMesh>()
      for (const mesh of world.meshes) {
        const { id, original } = sources.get(mesh.id)!
        const key = [id, String(revision)]
        meshes.set(mesh.id, {
          ...mesh,
          vertices: Array.from({ length: mesh.positions.length / 3 }, (_, i) => [
            ...key,
            'vertex',
            String(original?.[i] ?? i),
          ]),
          faces: Array.from({ length: mesh.indices.length / 3 }, (_, i) => [
            ...key,
            'triangle',
            String(i),
          ]),
        })
      }
      const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
      const instances = world.instances.map(
        ({ id, mesh, surface, position, rotation, scale }, i): ArtifactInstance => {
          const m = compose(
            position,
            rotation,
            typeof scale === 'number' ? [scale, scale, scale] : scale,
          )
          const matrix: Affine = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], ...position]
          return {
            id,
            part: parts.instances[i].id,
            mesh: meshes.get(mesh)!,
            matrix,
            material: surface,
            tint: surfaces.get(surface)!.baseColor ?? [1, 1, 1, 1],
          }
        },
      )
      return {
        world,
        artifact: {
          revision,
          meshes: [...meshes.values()],
          instances,
          losses: [
            ...notes,
            'Source polygon boundaries and procedural history are unavailable.',
            'Only the imported world retains full material, texture and lighting data.',
          ],
        },
      }
    },
    'validation',
    'render.gltf',
  )
}
