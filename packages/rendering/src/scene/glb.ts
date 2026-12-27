import { attempt, type ArtifactInstance, type ModelArtifact, type Result } from '../engine'
import { fault } from '../ir/fault'
import { modelWorld, type ModelWorldOptions } from './model'
import type { Mesh, Surface, TextureData } from './types'
import { staticImages, writeStaticMaterial, type GlbFinish } from './static-pbr'

const omitted = {
  calls: 'Generated geometry replaces the call graph.',
  history: 'A static snapshot has no edit history.',
  selection: 'Selections belong to the source evaluation.',
  polygons: 'Triangle indices replace editable polygon loops.',
  corners: 'UV coordinates survive, but editable corner keys do not.',
  role: 'Semantic roles are absent from the triangle stream.',
  attachment: 'Static placements replace attachment constraints.',
  collision: 'Collision constraints are not renderable geometry.',
  attributes: 'Custom attributes have no static mapping.',
  wear: 'World-dependent wear is frozen at the recorded time.',
  program: 'The material program is reduced to opaque PBR factors.',
  rig: 'A posed mesh replaces joints and animation.',
  weights: 'Static positions replace per-vertex influences.',
  sculpt: 'A static surface replaces authored brush strokes.',
  upstream: 'The source artifact already reports a conversion loss.',
  surface: 'Triangles replace the control net and patch boundaries.',
  pattern: 'Baked textures replace the authored pattern.',
  thickness: 'Normal-incidence attenuation replaces view-dependent optical depth.',
  environment: 'The live lighting and environment are not part of this geometry snapshot.',
  lod: 'Only the full-detail geometry survives.',
} as const
export type GlbLossKind = keyof typeof omitted
export type ModelGlbOptions = Readonly<{
  document: string
  outputRevision: number
  time: number
  quality: string
  /** An omitted feature not explicitly allowed here rejects the whole export. */
  allowLoss: readonly GlbLossKind[]
  /** Information known to the host that is no longer present in the display artifact. */
  sourceFeatures?: readonly Readonly<{ item: GlbLossKind; path: readonly string[] }>[]
  placement?: (item: ArtifactInstance) => readonly string[]
  paint?: ModelWorldOptions['paint']
  /** Default is the original opaque-only profile. Static PBR requires full detail and explicit bindings. */
  profile?: 'model.glb@1' | 'pbr-static@2'
  finish?: (item: ArtifactInstance) => GlbFinish
  textures?: readonly TextureData[]
  /** Supply a synchronous RGBA8 encoder when maps are used. */
  encodePng?: (texture: TextureData) => Uint8Array
}>
type Mapping = Readonly<{
  placement: readonly string[]
  node: number
  primitive: number
  material: number
  region?: string
}>
type Loss = Readonly<{
  item: GlbLossKind
  path: readonly string[]
  reason: string
  replacement: string
}>
export type ModelGlb = Readonly<{
  bytes: Uint8Array
  report: {
    method: 'model.glb@1' | 'pbr-static@2'
    pose?: Readonly<{ tick: number; editRevision: number }>
    document: string
    sourceRevision: number
    outputRevision: number
    time: number
    quality: string
    mapping: readonly Mapping[]
    losses: readonly Loss[]
  }
}>

function pbr(surface: Surface) {
  const baseColorFactor = surface.baseColor ?? [1, 1, 1, 1]
  if (
    baseColorFactor.length !== 4 ||
    baseColorFactor[3] !== 1 ||
    baseColorFactor.some((v) => v < 0 || v > 1) ||
    surface.alphaCutoff !== undefined
  )
    throw fault('glbMaterial', [surface.id], 'Expected an opaque linear RGBA colour in [0, 1].')
  return {
    baseColorFactor,
    metallicFactor: surface.metallic ?? 1,
    roughnessFactor: surface.roughness ?? 1,
  }
}

function binaryTable() {
  const views: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = []
  const accessors: object[] = []
  const chunks: (Float32Array | Uint32Array | Uint8Array)[] = []
  let size = 0
  function image(data: Uint8Array) {
    const index = views.length
    views.push({ buffer: 0, byteOffset: size, byteLength: data.byteLength })
    const aligned = new Uint8Array(Math.ceil(data.byteLength / 4) * 4)
    aligned.set(data)
    chunks.push(aligned)
    size += aligned.length
    return index
  }
  function accessor(data: Float32Array | Uint32Array, width: number, position = false) {
    const integer = data instanceof Uint32Array
    const bufferView = views.length
    views.push({
      buffer: 0,
      byteOffset: size,
      byteLength: data.byteLength,
      target: integer ? 34963 : 34962,
    })
    chunks.push(data)
    size += data.byteLength
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    if (position)
      for (let i = 0; i < data.length; i++) {
        min[i % 3] = Math.min(min[i % 3], data[i])
        max[i % 3] = Math.max(max[i % 3], data[i])
      }
    return (
      accessors.push({
        bufferView,
        componentType: integer ? 5125 : 5126,
        count: data.length / width,
        type: width === 1 ? 'SCALAR' : 'VEC' + width,
        ...(position && { min, max }),
      }) - 1
    )
  }
  function geometry(mesh: Mesh) {
    if (mesh.colors?.some((c) => c < 0 || c > 1))
      throw fault('glbColor', [mesh.id], 'Vertex colors must be in [0, 1].')
    return {
      attributes: {
        POSITION: accessor(mesh.positions, 3, true),
        NORMAL: accessor(mesh.normals, 3),
        ...(mesh.tangents && { TANGENT: accessor(mesh.tangents, 4) }),
        ...(mesh.uvs && { TEXCOORD_0: accessor(mesh.uvs, 2) }),
        ...(mesh.colors && { COLOR_0: accessor(mesh.colors, 4) }),
      },
      indices: accessor(mesh.indices, 1),
    }
  }
  function encode(document: object) {
    const json = new TextEncoder().encode(
      JSON.stringify({
        asset: { version: '2.0', generator: 'Everlight' },
        ...document,
        buffers: [{ byteLength: size }],
        bufferViews: views,
        accessors,
      }),
    )
    const padded = Math.ceil(json.length / 4) * 4
    const length = 28 + padded + size
    if (length > 0xffffffff) throw fault('glbSize', [], 'The GLB exceeds its 32-bit length field.')
    const bytes = new Uint8Array(length),
      view = new DataView(bytes.buffer)
    const word = (offset: number, n: number) => view.setUint32(offset, n, true)
    word(0, 0x46546c67)
    word(4, 2)
    word(8, length)
    word(12, padded)
    word(16, 0x4e4f534a)
    bytes.set(json, 20)
    bytes.fill(0x20, 20 + json.length, 20 + padded)
    word(20 + padded, size)
    word(24 + padded, 0x004e4942)
    // Image chunks include padding in the buffer but not in their buffer view.
    let offset = 28 + padded
    for (const chunk of chunks) {
      if (chunk instanceof Uint8Array) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
        continue
      }
      const integer = chunk instanceof Uint32Array
      for (let i = 0; i < chunk.length; i++, offset += 4)
        if (integer) word(offset, chunk[i])
        else view.setFloat32(offset, chunk[i], true)
    }
    return bytes
  }
  return { geometry, encode, image }
}

/** Encode the detailed static display as GLB 2.0 and a separate provenance report.
 * No file is written. A required edit, rig or material feature cannot be silently dropped. */
export function exportModelGlb(artifact: ModelArtifact, options: ModelGlbOptions): Result<ModelGlb> {
  return attempt(
    () => {
      const { document, outputRevision, time, quality, allowLoss } = options
      if (
        !document ||
        !quality ||
        !Number.isFinite(time) ||
        !Number.isSafeInteger(outputRevision) ||
        outputRevision < 0 ||
        artifact.revision < 0 ||
        !artifact.instances.length
      )
        throw fault('glbSource', [], 'Expected a nonempty document, source, snapshot and file revision.')
      const method = options.profile ?? 'model.glb@1'
      const physical = method === 'pbr-static@2'
      if (
        physical
          ? quality !== 'full' || !options.finish || !options.paint
          : method !== 'model.glb@1' || options.finish || options.textures || options.encodePng
      )
        throw fault(
          'glbProfile',
          [document, 'profile'],
          'Expected an explicit static profile, mapped materials and full detail.',
        )
      const losses: Loss[] = []
      function loss(item: GlbLossKind, path: readonly string[], replacement = 'none') {
        if (!Object.hasOwn(omitted, item) || !allowLoss.includes(item))
          throw fault(
            'glbRequired',
            [document, ...path, item],
            'The static file cannot preserve this feature.',
            { item },
          )
        losses.push({ item, path: [document, ...path], reason: omitted[item], replacement })
      }
      for (const item of ['calls', 'history', 'selection', 'polygons', 'corners'] as const)
        loss(
          item,
          [],
          item === 'calls' || item === 'polygons'
            ? 'triangles'
            : item === 'corners'
              ? 'vertex attributes'
              : 'none',
        )
      for (const { item, path } of options.sourceFeatures ?? [])
        loss(
          item,
          path,
          item === 'rig' || item === 'weights' || item === 'sculpt'
            ? 'posed vertices'
            : item === 'wear' || item === 'program'
              ? 'PBR factors'
              : item === 'surface'
                ? 'triangles'
                : item === 'pattern'
                  ? 'texture'
                  : item === 'lod'
                    ? 'full detail'
                    : 'none',
        )
      if (physical && artifact.pose && !options.sourceFeatures?.some((f) => f.item === 'rig'))
        loss('rig', ['pose'], 'posed vertices')
      for (const [i, reason] of artifact.losses.entries())
        loss('upstream', ['losses', String(i)], reason)
      const known = new Map(artifact.meshes.map((mesh) => [mesh.id, mesh]))
      if (known.size !== artifact.meshes.length)
        throw fault('glbMesh', ['meshes'], 'Mesh IDs must be unique.')
      const groups = new Map<string, number[]>()
      artifact.instances.forEach((item, i) => {
        if (!item.part || known.get(item.mesh.id) !== item.mesh)
          throw fault('glbMesh', ['instances', i], 'Expected an owned mesh and a placement key.')
        const group = groups.get(item.part)
        if (group) {
          if (item.matrix.some((x, k) => x !== artifact.instances[group[0]].matrix[k]))
            throw fault(
              'glbPlacement',
              ['instances', i],
              'All material regions must have one placement transform.',
            )
          group.push(i)
        } else groups.set(item.part, [i])
      })
      const world = modelWorld(artifact, { paint: options.paint, textures: options.textures })
      const binary = binaryTable()
      const table = staticImages(world.textures, options.encodePng, binary.image)
      const geometry = new Map(world.meshes.map((mesh) => [mesh.id, binary.geometry(mesh)]))
      const materials: object[] = [],
        meshes: object[] = [],
        nodes: object[] = []
      const materialIds = new Map<string, number>(),
        meshIds = new Map<string, number>()
      const mapping: Mapping[] = []
      const addresses = new Set<string>()
      for (const [part, group] of groups) {
        const node = nodes.length,
          first = group[0]
        const pose = world.instances[first]
        const placement = [...(options.placement?.(artifact.instances[first]) ?? [part])]
        const address = JSON.stringify(placement)
        if (!placement.length || placement.some((k) => !k) || addresses.has(address))
          throw fault('glbPlacement', ['instances', first], 'Expected a unique nonempty placement path.')
        addresses.add(address)
        const primitives = group.map((i, primitive) => {
          const item = artifact.instances[i]
          const surface = world.surfaces[i]
          const path = [...placement, item.material ?? String(primitive)]
          if (physical && item.mesh.charts?.some(Boolean)) loss('surface', path, 'triangles')
          if (item.mesh.faceRoles?.some((role) => role !== null)) loss('role', path)
          if (
            !physical &&
            (surface.program !== 'standard' ||
              surface.extra?.length ||
              surface.emissive?.some((x) => x !== 0) ||
              surface.normalScale !== undefined ||
              surface.occlusion !== undefined)
          )
            loss('program', path, 'PBR factors')
          const entry = {
            name: item.material,
            ...(physical
              ? writeStaticMaterial(
                  surface,
                  item.mesh,
                  options.finish!(item),
                  table,
                  [document, ...path],
                  () => loss('thickness', path, 'normal-incidence base color'),
                )
              : { pbrMetallicRoughness: pbr(surface) }),
          }
          const key = JSON.stringify(entry)
          let material = materialIds.get(key)
          if (material === undefined) {
            material = materials.push(entry) - 1
            materialIds.set(key, material)
          }
          mapping.push({
            placement,
            node,
            primitive,
            material,
            ...(item.material !== undefined && { region: item.material }),
          })
          return { ...geometry.get(world.instances[i].mesh)!, material }
        })
        // Material variants share accessors, never the primitive's material index.
        const key = JSON.stringify(primitives)
        let mesh = meshIds.get(key)
        if (mesh === undefined) {
          mesh = meshes.push({ primitives }) - 1
          meshIds.set(key, mesh)
        }
        nodes.push({
          name: part,
          mesh,
          translation: pose.position,
          rotation: pose.rotation,
          scale: typeof pose.scale === 'number' ? [pose.scale, pose.scale, pose.scale] : pose.scale,
        })
      }
      const bytes = binary.encode({
        scene: 0,
        scenes: [{ nodes: nodes.map((_, i) => i) }],
        nodes,
        meshes,
        materials,
        ...table.definitions(),
      })
      return {
        bytes,
        report: {
          method,
          ...(physical &&
            artifact.pose && {
              pose: { tick: artifact.pose.tick, editRevision: artifact.pose.editRevision },
            }),
          document,
          sourceRevision: artifact.revision,
          outputRevision,
          time,
          quality,
          mapping,
          losses,
        },
      }
    },
    'validation',
    'render.glb',
  )
}
