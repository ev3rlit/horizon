import { asFault, fault } from '../ir/fault'
import { readStaticMaterial, staticExtensions, type GlbFinish } from './static-pbr'
import { err, ok, type Result } from '../engine'
import { compose, cross, decompose, dot, multiply, normalize, rotate, type Matrix } from './math'
import { deriveTangents } from './meshes'
import type { Instance, Light, Mesh, RenderWorld, Surface, TextureData, Vec3 } from './types'

/** What a glTF material says about how it is drawn, for choosing a material program. */
export type GltfMaterial = Readonly<{
  name: string
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND'
  doubleSided: boolean
  extensions: readonly string[]
  /** Present only for a validated static PBR binding. */
  finish?: GlbFinish
}>
export type GltfOptions = Readonly<{
  /** Put before every id, so that several files can share a world. Default `gltf`. */
  prefix?: string
  /** Opt into pbr-static@2 coating, transmission and emission semantics. */
  profile?: 'model.glb@1' | 'pbr-static@2'
  /** Material program for each material. Default: `standard` for all. */
  program?: (material: GltfMaterial) => string
  /** Loads a relative URI. Without it a file that refers to other files is rejected. */
  load?: (uri: string) => Promise<Uint8Array>
  /** Decodes a PNG or JPEG to RGBA. Default: the image decoder of the browser. */
  decode?: (data: Uint8Array, mimeType: string) => Promise<DecodedImage>
  /** Scene to take. Default: the scene that the file names, or its first. */
  scene?: number
}>
export type DecodedImage = Readonly<{ width: number; height: number; pixels: Uint8Array }>
export type GltfParts = Pick<RenderWorld, 'meshes' | 'textures' | 'surfaces' | 'instances' | 'lights'> &
  Readonly<{
    /** What the file contains but a RenderWorld cannot express, e.g. animations. */
    notes: readonly string[]
  }>

type Info = Readonly<{ index: number; texCoord?: number; extensions?: Record<string, unknown> }>
type Material = Readonly<{
  name?: string
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND'
  alphaCutoff?: number
  doubleSided?: boolean
  emissiveFactor?: Vec3
  emissiveTexture?: Info
  normalTexture?: Info & Readonly<{ scale?: number }>
  occlusionTexture?: Info & Readonly<{ strength?: number }>
  pbrMetallicRoughness?: Readonly<{
    baseColorFactor?: readonly [number, number, number, number]
    baseColorTexture?: Info
    metallicFactor?: number
    roughnessFactor?: number
    metallicRoughnessTexture?: Info
  }>
  extensions?: Readonly<Record<string, Record<string, unknown>>>
}>
type Primitive = Readonly<{
  attributes: Readonly<Record<string, number>>
  indices?: number
  material?: number
  mode?: number
  targets?: readonly Readonly<Record<string, number>>[]
  extensions?: Record<string, unknown>
}>
type Node = Readonly<{
  name?: string
  children?: readonly number[]
  mesh?: number
  weights?: readonly number[]
  skin?: number
  camera?: number
  matrix?: readonly number[]
  translation?: Vec3
  rotation?: readonly [number, number, number, number]
  scale?: Vec3
  extensions?: Readonly<Record<string, Record<string, unknown>>>
}>
type Accessor = Readonly<{
  bufferView?: number
  byteOffset?: number
  componentType: number
  normalized?: boolean
  count: number
  type: string
  sparse?: Readonly<{
    count: number
    indices: Readonly<{ bufferView: number; byteOffset?: number; componentType: number }>
    values: Readonly<{ bufferView: number; byteOffset?: number }>
  }>
}>
export type Gltf = Readonly<{
  asset?: Readonly<{ version?: string; minVersion?: string }>
  extensionsUsed?: readonly string[]
  extensionsRequired?: readonly string[]
  scene?: number
  scenes?: readonly Readonly<{ nodes?: readonly number[] }>[]
  nodes?: readonly Node[]
  meshes?: readonly Readonly<{
    name?: string
    primitives: readonly Primitive[]
    weights?: readonly number[]
  }>[]
  materials?: readonly Material[]
  textures?: readonly Readonly<{ source?: number; sampler?: number }>[]
  samplers?: readonly Readonly<{ wrapS?: number; wrapT?: number }>[]
  images?: readonly Readonly<{ uri?: string; bufferView?: number; mimeType?: string }>[]
  buffers?: readonly Readonly<{ uri?: string; byteLength: number }>[]
  bufferViews?: readonly Readonly<{
    buffer: number
    byteOffset?: number
    byteLength: number
    byteStride?: number
    extensions?: Record<string, unknown>
  }>[]
  accessors?: readonly Accessor[]
  animations?: readonly {
    channels: readonly { sampler: number; target: { node: number; path: string } }[]
    samplers: readonly { input: number; output: number; interpolation?: string }[]
  }[]
  skins?: readonly { joints: readonly number[]; skeleton?: number; inverseBindMatrices?: number }[]
  extensions?: Readonly<Record<string, Record<string, unknown>>>
}>

const supported = new Set(['KHR_materials_emissive_strength', 'KHR_lights_punctual'])
/** Range of a light that states none: beyond it the illuminance is below this many lux. */
const faintest = 0.01

/** Loads a glTF 2.0 file, binary or JSON, as parts of a RenderWorld. Units and axes already
 * agree: metres, y up, linear factors and sRGB colour textures. Throws an EngineFault for
 * anything that would be drawn wrongly. */
export async function loadGltf(
  data: ArrayBuffer | Uint8Array | string,
  options: GltfOptions = {},
): Promise<GltfParts> {
  return readGltf(data, options)
}

/** Optional source correspondence for modeling. Flat normals duplicate display vertices. */
export type PrimitiveSource = Readonly<{ id: string; original?: Uint32Array }>
export async function readGltf(
  data: ArrayBuffer | Uint8Array | string,
  options: GltfOptions,
  sources?: Map<string, PrimitiveSource>,
): Promise<GltfParts> {
  const { gltf, binary } = parse(data)
  const prefix = options.prefix ?? 'gltf'
  const notes = check(gltf, options.profile)
  const buffers = await Promise.all(
    (gltf.buffers ?? []).map(async (buffer, i) => {
      const bytes =
        buffer.uri === undefined ? binary : await fetchUri(buffer.uri, ['buffers', i, 'uri'], options)
      if (!bytes)
        throw fault('gltfBuffer', ['buffers', i], 'Only the first buffer of a .glb may omit its URI.')
      if (bytes.byteLength < buffer.byteLength)
        throw fault('gltfBuffer', ['buffers', i], 'The buffer is shorter than it states.', {
          bytes: bytes.byteLength,
          expected: buffer.byteLength,
        })
      return bytes
    }),
  )
  const read = accessorReader(gltf, buffers)
  const { textures, idOf } = textureTable(gltf, prefix, notes)
  const surfaces: Surface[] = []
  const surfaceOf = (material: number | undefined, path: (string | number)[]): string => {
    const id = `${prefix}/material/${material ?? 'default'}`
    if (surfaces.some((surface) => surface.id === id)) return id
    const source = material === undefined ? {} : at(gltf.materials, material, path)
    surfaces.push(readMaterial(id, source, ['materials', material ?? 0], idOf, options))
    return id
  }

  const meshes: Mesh[] = []
  const primitives = new Map<number, readonly Readonly<{ mesh: Mesh; surface: string }>[]>()
  const primitivesOf = (index: number) => {
    const known = primitives.get(index)
    if (known) return known
    const source = at(gltf.meshes, index, ['meshes'])
    const list = source.primitives.map((primitive, i) => {
      const path = ['meshes', index, 'primitives', i]
      if (primitive.targets?.length) notes.add('Morph targets are not loaded; the base shape is used.')
      for (const name of Object.keys(primitive.attributes))
        if (!['POSITION', 'NORMAL', 'TANGENT', 'TEXCOORD_0', 'COLOR_0'].includes(name))
          notes.add(`Vertex attribute ${name} is not loaded.`)
      const mesh = readPrimitive(`${prefix}/mesh/${index}/${i}`, primitive, path, read, sources)
      const surface = surfaceOf(primitive.material, [...path, 'material'])
      const material = primitive.material === undefined ? {} : gltf.materials![primitive.material]
      checkCoordinates(material, primitive, path)
      return { mesh, surface }
    })
    primitives.set(index, list)
    return list
  }

  const instances: Instance[] = []
  const lights: Light[] = []
  const used = new Set<string>()
  const visit = (index: number, parent: Matrix, depth: number) => {
    const path = ['nodes', index]
    const node = at(gltf.nodes, index, ['nodes'])
    if (depth > 512) throw fault('gltfCycle', path, 'The nodes contain a cycle.')
    const local =
      node.matrix ?? compose(node.translation ?? [0, 0, 0], node.rotation, node.scale ?? [1, 1, 1])
    const world = multiply(parent, local)
    if (node.skin !== undefined) notes.add('Skins are not loaded; meshes keep their bind pose.')
    if (node.camera !== undefined) notes.add('Cameras are not loaded.')
    const light = node.extensions?.KHR_lights_punctual?.light
    if (typeof light === 'number') lights.push(readLight(gltf, light, world, `${prefix}/light/${index}`))
    if (node.mesh !== undefined)
      primitivesOf(node.mesh).forEach(({ mesh, surface }, i) => {
        // Uneven scale under a rotation shears, which an instance cannot hold. Such a mesh is
        // baked instead, and it keeps its exact shape.
        const parts = decompose(world)
        const baked = parts ? mesh : bakeLinear(mesh, world, `${mesh.id}@${index}`)
        if (!parts && sources) sources.set(baked.id, sources.get(mesh.id)!)
        if (!used.has(baked.id)) meshes.push(baked)
        used.add(baked.id)
        const position = [world[12], world[13], world[14]] as const
        instances.push({
          id: `${prefix}/node/${index}/${i}`,
          mesh: baked.id,
          surface,
          position,
          ...(parts && { rotation: parts.rotation, scale: parts.scale }),
        })
      })
    for (const child of node.children ?? []) visit(child, world, depth + 1)
  }
  const identity = compose([0, 0, 0])
  const scene = options.scene ?? gltf.scene ?? 0
  const roots = gltf.scenes ? at(gltf.scenes, scene, ['scenes']).nodes : undefined
  // A file without scenes is a library; everything that is nobody's child is taken.
  const children = new Set((gltf.nodes ?? []).flatMap((node) => node.children ?? []))
  const start =
    roots ?? (gltf.scenes ? [] : (gltf.nodes ?? []).map((_, i) => i).filter((i) => !children.has(i)))
  for (const root of start) visit(root, identity, 0)

  const images = new Map<number, Promise<DecodedImage>>()
  const loadImage = (index: number) => {
    const known = images.get(index)
    if (known) return known
    const path = ['images', index]
    const image = at(gltf.images, index, ['images'])
    const bytes =
      image.bufferView !== undefined
        ? Promise.resolve(viewBytes(gltf, buffers, image.bufferView, path))
        : image.uri !== undefined
          ? fetchUri(image.uri, [...path, 'uri'], options)
          : Promise.reject(fault('gltfImage', path, 'The image has neither a URI nor a buffer view.'))
    const decoded = bytes.then((data) => {
      const type = image.mimeType ?? imageType(data, path)
      return (options.decode ?? decodeInBrowser)(data, type)
    })
    images.set(index, decoded)
    return decoded
  }
  const loaded = await Promise.all(
    [...textures.values()].map(async ({ id, image, encoding }): Promise<TextureData> => {
      const { width, height, pixels } = await loadImage(image)
      return { id, width, height, encoding, pixels }
    }),
  )
  return { meshes, textures: loaded, surfaces, instances, lights, notes: [...notes] }
}
/** Loads a glTF 2.0 file and returns a problem as a failed Result instead of throwing it. */
export async function loadGltfResult(
  data: ArrayBuffer | Uint8Array | string,
  options: GltfOptions = {},
): Promise<Result<GltfParts>> {
  try {
    return ok(await loadGltf(data, options))
  } catch (error) {
    return err(asFault(error, 'gltf').data)
  }
}

function at<T>(list: readonly T[] | undefined, index: number, path: (string | number)[]): T {
  const item = list?.[index]
  if (item === undefined)
    throw fault('gltfReference', [...path, index], 'The file refers to an entry that does not exist.', {
      count: list?.length ?? 0,
    })
  return item
}

/** Parse a glTF JSON document or GLB container without resolving external resources. */
export function parse(data: ArrayBuffer | Uint8Array | string): {
  gltf: Gltf
  binary: Uint8Array | null
} {
  const readJson = (text: string): Gltf => {
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch (error) {
      throw fault('gltfSyntax', [], 'The file is not valid JSON.', { message: String(error) })
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw fault('gltfSyntax', [], 'The file must contain a JSON object.')
    return value as Gltf
  }
  if (typeof data === 'string') return { gltf: readJson(data), binary: null }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (part: Uint8Array) => new TextDecoder().decode(part)
  if (bytes.byteLength < 12 || view.getUint32(0, true) !== 0x46546c67)
    return { gltf: readJson(text(bytes)), binary: null }
  if (view.getUint32(4, true) !== 2)
    throw fault('gltfVersion', [], 'Only version 2 of the binary container is supported.', {
      version: view.getUint32(4, true),
    })
  const length = view.getUint32(8, true)
  if (length > bytes.byteLength)
    throw fault('gltfSyntax', [], 'The file is cut off.', { bytes: bytes.byteLength, expected: length })
  let gltf: Gltf | null = null
  let binary: Uint8Array | null = null
  for (let offset = 12; offset + 8 <= length;) {
    const size = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    if (offset + 8 + size > length) throw fault('gltfSyntax', [], 'A chunk is longer than the file.')
    const chunk = bytes.subarray(offset + 8, offset + 8 + size)
    if (type === 0x4e4f534a) gltf = readJson(text(chunk))
    // Unknown chunks are to be skipped, says the specification.
    else if (type === 0x004e4942) binary ??= chunk
    offset += 8 + size + ((4 - (size % 4)) % 4)
  }
  if (!gltf) throw fault('gltfSyntax', [], 'The binary file has no JSON chunk.')
  return { gltf, binary }
}

function check(gltf: Gltf, profile: GltfOptions['profile']): Set<string> {
  if (profile !== undefined && profile !== 'model.glb@1' && profile !== 'pbr-static@2')
    throw fault('gltfProfile', ['profile'], 'Unknown glTF material profile.')
  const supportedHere =
    profile === 'pbr-static@2' ? new Set([...supported, ...staticExtensions]) : supported
  if (profile === 'pbr-static@2') {
    const used = new Set(gltf.extensionsUsed)
    const required = new Set(gltf.extensionsRequired)
    const actual = new Set<string>()
    for (const [i, material] of (gltf.materials ?? []).entries()) {
      for (const name of Object.keys(material.extensions ?? {})) {
        actual.add(name)
        if (!used.has(name) || !required.has(name))
          throw fault(
            'gltfExtension',
            ['materials', i, 'extensions', name],
            'Static material extensions must be marked used and required.',
          )
      }
    }
    for (const name of staticExtensions)
      if ((used.has(name) || required.has(name)) && !actual.has(name))
        throw fault(
          'gltfExtension',
          ['extensionsRequired', name],
          'A declared material extension has no payload.',
        )
  }
  const version = gltf.asset?.minVersion ?? gltf.asset?.version
  if (!version?.startsWith('2.'))
    throw fault('gltfVersion', ['asset', 'version'], 'Only glTF 2.0 is supported.', {
      version: version ?? null,
    })
  gltf.extensionsRequired?.forEach((name, i) => {
    if (!supportedHere.has(name))
      throw fault(
        'gltfExtension',
        ['extensionsRequired', i],
        `The file cannot be read without ${name}, which is not supported.`,
        { extension: name },
      )
  })
  const notes = new Set<string>()
  for (const name of gltf.extensionsUsed ?? [])
    if (!supportedHere.has(name) && name !== 'KHR_texture_transform')
      notes.add(`The optional extension ${name} is not applied.`)
  if (gltf.animations?.length) notes.add('Animations are not loaded.')
  return notes
}

/** Decode an inline data URI or delegate external reads to the supplied loader. */
export async function fetchUri(
  uri: string,
  path: (string | number)[],
  options: GltfOptions,
): Promise<Uint8Array> {
  const data = /^data:[^,]*?(;base64)?,/.exec(uri)
  if (data) {
    const body = decodeURIComponent(uri.slice(data[0].length))
    const text = data[1] ? atob(body) : body
    return Uint8Array.from(text, (c) => c.charCodeAt(0))
  }
  if (!options.load)
    throw fault('gltfExternal', path, 'The file refers to another file. Pass `load` to read it.', {
      uri: uri.slice(0, 200),
    })
  return options.load(decodeURIComponent(uri))
}

function viewBytes(
  gltf: Gltf,
  buffers: readonly Uint8Array[],
  index: number,
  path: (string | number)[],
): Uint8Array {
  const view = at(gltf.bufferViews, index, [...path, 'bufferView'])
  const buffer = at(buffers, view.buffer, ['bufferViews', index, 'buffer'])
  const begin = view.byteOffset ?? 0
  if (begin + view.byteLength > buffer.byteLength)
    throw fault('gltfRange', ['bufferViews', index], 'The view reaches past the end of its buffer.')
  return buffer.subarray(begin, begin + view.byteLength)
}

const components: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
}
const numbers: Record<
  number,
  Readonly<{ size: number; read: (v: DataView, at: number) => number; max: number }>
> = {
  5120: { size: 1, read: (v, o) => v.getInt8(o), max: 127 },
  5121: { size: 1, read: (v, o) => v.getUint8(o), max: 255 },
  5122: { size: 2, read: (v, o) => v.getInt16(o, true), max: 32767 },
  5123: { size: 2, read: (v, o) => v.getUint16(o, true), max: 65535 },
  5125: { size: 4, read: (v, o) => v.getUint32(o, true), max: 4294967295 },
  5126: { size: 4, read: (v, o) => v.getFloat32(o, true), max: 1 },
}
type Read = (index: number, types: readonly string[], path: (string | number)[]) => Float64Array
/** Create a numeric accessor reader over resolved buffers. Strict mode limits total decoded attributes to 128 MiB per reader. */
export function accessorReader(gltf: Gltf, buffers: readonly Uint8Array[], strict = false): Read {
  // Dynamic files may expand tiny sparse inputs to a large in-memory surface.
  let remaining = 128 * 1024 * 1024
  const natural = (v: number) => Number.isSafeInteger(v) && v >= 0
  return (index, types, path) => {
    const accessor = at(gltf.accessors, index, path)
    const here = ['accessors', index]
    if (!types.includes(accessor.type))
      throw fault('gltfAccessor', here, `Expected the type ${types.join(' or ')}.`, {
        type: accessor.type,
      })
    const format = numbers[accessor.componentType]
    if (!format)
      throw fault('gltfAccessor', here, 'Unknown component type.', { type: accessor.componentType })
    const width = components[accessor.type]
    if (strict) {
      remaining -= accessor.count * width * 8
      if (!natural(accessor.count) || !accessor.count || !natural(remaining))
        throw fault('gltfRange', here, 'Invalid count or decoded attributes exceed 128 MiB.')
      const validate = (
        id: number,
        offset: number,
        size: number,
        pitch: number,
        count: number,
        sparse: boolean,
      ) => {
        const view = at(gltf.bufferViews, id, here)
        const step = view.byteStride ?? pitch
        if (
          !natural(id) ||
          !natural(offset) ||
          offset % size ||
          ((view.byteOffset ?? 0) + offset) % size ||
          (view.byteStride !== undefined &&
            (sparse || !natural(step) || step % 4 || step < pitch || step > 252)) ||
          offset + step * (count - 1) + pitch > view.byteLength
        )
          throw fault('gltfRange', here, 'Accessor offset, alignment, stride or range is invalid.')
      }
      if (accessor.bufferView !== undefined)
        validate(
          accessor.bufferView,
          accessor.byteOffset ?? 0,
          format.size,
          width * format.size,
          accessor.count,
          false,
        )
      else if (accessor.byteOffset !== undefined)
        throw fault('gltfRange', here, 'An offset needs a buffer view.')
      if (accessor.sparse) {
        const { count, indices, values } = accessor.sparse
        if (
          !natural(count) ||
          !count ||
          count > accessor.count ||
          ![5121, 5123, 5125].includes(indices.componentType)
        )
          throw fault('gltfRange', [...here, 'sparse'], 'Invalid sparse count or index type.')
        const size = numbers[indices.componentType].size
        validate(indices.bufferView, indices.byteOffset ?? 0, size, size, count, true)
        validate(
          values.bufferView,
          values.byteOffset ?? 0,
          format.size,
          width * format.size,
          count,
          true,
        )
      }
    }
    const out = new Float64Array(accessor.count * width)
    const convert = (value: number) =>
      !strict && accessor.normalized && accessor.componentType !== 5126
        ? Math.max(value / format.max, -1)
        : value
    const copy = (
      bytes: Uint8Array,
      offset: number,
      stride: number,
      count: number,
      put: (i: number) => number,
    ) => {
      if (count && offset + (count - 1) * stride + width * format.size > bytes.byteLength)
        throw fault('gltfRange', here, 'The accessor reaches past the end of its view.')
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      for (let i = 0; i < count; i++) {
        const base = put(i) * width
        for (let c = 0; c < width; c++)
          out[base + c] = convert(format.read(view, offset + i * stride + c * format.size))
      }
    }
    if (accessor.bufferView !== undefined) {
      const stride = at(gltf.bufferViews, accessor.bufferView, here).byteStride || width * format.size
      const bytes = viewBytes(gltf, buffers, accessor.bufferView, here)
      copy(bytes, accessor.byteOffset ?? 0, stride, accessor.count, (i) => i)
    }
    if (accessor.sparse) {
      const { count, indices, values } = accessor.sparse
      const type = numbers[indices.componentType]
      const bytes = viewBytes(gltf, buffers, indices.bufferView, here)
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      let previous = -1
      const target = (i: number) => {
        const element = type.read(view, (indices.byteOffset ?? 0) + i * type.size)
        if (strict && element <= previous)
          throw fault(
            'gltfRange',
            [...here, 'sparse', 'indices', i],
            'Sparse indices must be strictly increasing.',
          )
        previous = element
        if (element >= accessor.count)
          throw fault('gltfRange', [...here, 'sparse'], 'A sparse index is out of range.')
        return element
      }
      copy(
        viewBytes(gltf, buffers, values.bufferView, here),
        values.byteOffset ?? 0,
        width * format.size,
        count,
        target,
      )
    }
    if (strict && !out.every(Number.isFinite))
      throw fault('gltfAccessor', here, 'An attribute contains non-finite values.')
    return out
  }
}

function readPrimitive(
  id: string,
  primitive: Primitive,
  path: (string | number)[],
  read: Read,
  sources?: Map<string, PrimitiveSource>,
): Mesh {
  const mode = primitive.mode ?? 4
  if (mode < 4 || mode > 6)
    throw fault('gltfMode', [...path, 'mode'], 'Points and lines are not supported.', { mode })
  const { POSITION, NORMAL, TANGENT, TEXCOORD_0, COLOR_0 } = primitive.attributes
  if (POSITION === undefined)
    throw fault('gltfAttribute', [...path, 'attributes'], 'The primitive has no positions.')
  const positions = Float32Array.from(read(POSITION, ['VEC3'], path))
  const count = positions.length / 3
  const list =
    primitive.indices === undefined
      ? Uint32Array.from({ length: count }, (_, i) => i)
      : Uint32Array.from(read(primitive.indices, ['SCALAR'], path))
  const indices = triangles(list, mode)
  sources?.set(id, { id, original: NORMAL === undefined ? indices : undefined })
  const uvs = TEXCOORD_0 === undefined ? undefined : Float32Array.from(read(TEXCOORD_0, ['VEC2'], path))
  const colors = COLOR_0 === undefined ? undefined : read(COLOR_0, ['VEC3', 'VEC4'], path)
  const mesh = {
    id,
    positions,
    uvs,
    colors:
      colors &&
      (colors.length === count * 4
        ? Float32Array.from(colors)
        : Float32Array.from({ length: count * 4 }, (_, i) =>
            i % 4 === 3 ? 1 : colors[Math.floor(i / 4) * 3 + (i % 4)],
          )),
    indices,
  }
  const drop = <T extends object>(value: T) =>
    Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
  if (NORMAL === undefined) {
    // The specification asks for flat normals, so vertices can no longer be shared, and any
    // given tangents are to be ignored.
    const flat = unshare(mesh)
    return drop({ ...flat, tangents: deriveTangents(flat) })
  }
  const whole = { ...mesh, normals: Float32Array.from(read(NORMAL, ['VEC3'], path)) }
  return drop({
    ...whole,
    tangents:
      TANGENT === undefined ? deriveTangents(whole) : Float32Array.from(read(TANGENT, ['VEC4'], path)),
  })
}
function triangles(list: Uint32Array, mode: number): Uint32Array {
  if (mode === 4) return list
  const out: number[] = []
  for (let i = 0; i + 2 < list.length; i++)
    if (mode === 6) out.push(list[i + 1], list[i + 2], list[0])
    else if (i % 2) out.push(list[i + 1], list[i], list[i + 2])
    else out.push(list[i], list[i + 1], list[i + 2])
  return Uint32Array.from(out)
}
function unshare(mesh: Omit<Mesh, 'normals'>): Mesh {
  const { indices } = mesh
  const pick = (data: Float32Array, width: number) => {
    const out = new Float32Array(indices.length * width)
    indices.forEach((v, i) => out.set(data.subarray(v * width, (v + 1) * width), i * width))
    return out
  }
  const positions = pick(mesh.positions, 3)
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 9) {
    const p = (k: number): Vec3 => [positions[i + k], positions[i + k + 1], positions[i + k + 2]]
    const [a, b, c] = [p(0), p(3), p(6)]
    const n = normalize(
      cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]),
    )
    for (let k = 0; k < 9; k += 3) normals.set(n, i + k)
  }
  return {
    id: mesh.id,
    positions,
    normals,
    ...(mesh.uvs && { uvs: pick(mesh.uvs, 2) }),
    ...(mesh.colors && { colors: pick(mesh.colors, 4) }),
    indices: Uint32Array.from(indices, (_, i) => i),
  }
}
/** Applies the linear part of a matrix to a mesh, including its winding when it mirrors. */
export function bakeLinear(mesh: Mesh, m: Matrix, id: string): Mesh {
  const [x, y, z] = [0, 4, 8].map((i): Vec3 => [m[i], m[i + 1], m[i + 2]])
  const volume = dot(cross(x, y), z)
  const sign = volume < 0 ? -1 : 1
  const cofactors = [cross(y, z), cross(z, x), cross(x, y)]
  const apply = (data: Float32Array, width: number, axes: readonly Vec3[], unit: number | null) => {
    const out = new Float32Array(data)
    for (let i = 0; i < data.length; i += width) {
      const v = [0, 1, 2].map(
        (r) => axes[0][r] * data[i] + axes[1][r] * data[i + 1] + axes[2][r] * data[i + 2],
      ) as unknown as Vec3
      const n = unit === null ? v : normalize(v)
      out.set(unit === null ? n : [n[0] * unit, n[1] * unit, n[2] * unit], i)
    }
    return out
  }
  const tangents = mesh.tangents && apply(mesh.tangents, 4, [x, y, z], 1)
  if (tangents) for (let i = 3; i < tangents.length; i += 4) tangents[i] *= sign
  return {
    ...mesh,
    id,
    positions: apply(mesh.positions, 3, [x, y, z], null),
    normals: apply(mesh.normals, 3, cofactors, sign),
    ...(tangents && { tangents }),
    indices:
      sign > 0 ? mesh.indices : mesh.indices.map((_, i, all) => all[i - (i % 3) + [0, 2, 1][i % 3]]),
  }
}

type TextureUse = Readonly<{ id: string; image: number; encoding: 'color' | 'data' }>
function textureTable(gltf: Gltf, prefix: string, notes: Set<string>) {
  const textures = new Map<string, TextureUse>()
  const idOf = (info: Info | undefined, encoding: 'color' | 'data', path: (string | number)[]) => {
    if (!info) return undefined
    if (info.extensions?.KHR_texture_transform)
      throw fault(
        'gltfExtension',
        [...path, 'extensions', 'KHR_texture_transform'],
        'Texture transforms are not supported. Bake them into the UVs before exporting.',
        { extension: 'KHR_texture_transform' },
      )
    const texture = at(gltf.textures, info.index, [...path, 'index'])
    if (texture.source === undefined)
      throw fault('gltfImage', ['textures', info.index], 'The texture has no image in a core format.')
    const sampler = texture.sampler === undefined ? {} : at(gltf.samplers, texture.sampler, ['samplers'])
    // Differs only at the border for coordinates between 0 and 1, so the file is still usable.
    if ([sampler.wrapS, sampler.wrapT].some((wrap) => wrap !== undefined && wrap !== 10497))
      notes.add('Clamped and mirrored textures repeat instead.')
    // One image may serve as colour and as data, which decode differently.
    const id = `${prefix}/image/${texture.source}/${encoding}`
    textures.set(id, { id, image: texture.source, encoding })
    return id
  }
  return { textures, idOf }
}
function checkCoordinates(material: Material, primitive: Primitive, path: (string | number)[]) {
  const pbr = material.pbrMetallicRoughness
  const infos = {
    baseColorTexture: pbr?.baseColorTexture,
    metallicRoughnessTexture: pbr?.metallicRoughnessTexture,
    normalTexture: material.normalTexture,
    occlusionTexture: material.occlusionTexture,
    emissiveTexture: material.emissiveTexture,
  }
  for (const [name, info] of Object.entries(infos)) {
    if (!info) continue
    if (info.texCoord)
      throw fault(
        'gltfTexCoord',
        ['materials', primitive.material!, name, 'texCoord'],
        'Only TEXCOORD_0 is supported.',
        {
          texCoord: info.texCoord,
        },
      )
    if (primitive.attributes.TEXCOORD_0 === undefined)
      throw fault('gltfAttribute', [...path, 'attributes'], 'A textured primitive needs TEXCOORD_0.')
  }
}
function readMaterial(
  id: string,
  material: Material,
  path: (string | number)[],
  idOf: ReturnType<typeof textureTable>['idOf'],
  options: GltfOptions,
): Surface {
  const pbr = material.pbrMetallicRoughness ?? {}
  const alphaMode = material.alphaMode ?? 'OPAQUE'
  const strength = material.extensions?.KHR_materials_emissive_strength?.emissiveStrength
  const factor = typeof strength === 'number' ? strength : 1
  const emissive = material.emissiveFactor ?? [0, 0, 0]
  const textures = {
    baseColor: idOf(pbr.baseColorTexture, 'color', [
      ...path,
      'pbrMetallicRoughness',
      'baseColorTexture',
    ]),
    metallicRoughness: idOf(pbr.metallicRoughnessTexture, 'data', [
      ...path,
      'pbrMetallicRoughness',
      'metallicRoughnessTexture',
    ]),
    normal: idOf(material.normalTexture, 'data', [...path, 'normalTexture']),
    occlusion: idOf(material.occlusionTexture, 'data', [...path, 'occlusionTexture']),
    emissive: idOf(material.emissiveTexture, 'color', [...path, 'emissiveTexture']),
  }
  const binding = options.profile === 'pbr-static@2' ? readStaticMaterial(material, path) : undefined
  const given = Object.entries(textures).filter(([, texture]) => texture !== undefined)
  return {
    id,
    program:
      options.program?.({
        name: material.name ?? '',
        alphaMode,
        doubleSided: material.doubleSided ?? false,
        extensions: Object.keys(material.extensions ?? {}),
        ...(binding && { finish: binding.finish }),
      }) ??
      binding?.program ??
      'standard',
    ...(binding?.extra && { extra: binding.extra }),
    baseColor: pbr.baseColorFactor ?? [1, 1, 1, 1],
    metallic: pbr.metallicFactor ?? 1,
    roughness: pbr.roughnessFactor ?? 1,
    emissive: [emissive[0] * factor, emissive[1] * factor, emissive[2] * factor],
    normalScale: material.normalTexture?.scale ?? 1,
    occlusion: material.occlusionTexture?.strength ?? 1,
    ...(alphaMode === 'MASK' && { alphaCutoff: material.alphaCutoff ?? 0.5 }),
    ...(given.length > 0 && { textures: Object.fromEntries(given) }),
  }
}

function readLight(gltf: Gltf, index: number, world: Matrix, id: string): Light {
  const path = ['extensions', 'KHR_lights_punctual', 'lights']
  const list = gltf.extensions?.KHR_lights_punctual?.lights as
    | readonly Readonly<{
        type: 'directional' | 'point' | 'spot'
        color?: Vec3
        intensity?: number
        range?: number
        spot?: Readonly<{ innerConeAngle?: number; outerConeAngle?: number }>
      }>[]
    | undefined
  const light = at(list, index, path)
  const color = light.color ?? ([1, 1, 1] as const)
  const intensity = light.intensity ?? 1
  const position: Vec3 = [world[12], world[13], world[14]]
  const direction = normalize([-world[8], -world[9], -world[10]], rotate([0, 0, 0, 1], [0, 0, -1]))
  if (light.type === 'directional')
    return { kind: 'directional', id, direction, color, illuminance: intensity }
  const range = light.range ?? Math.max(1, Math.sqrt(intensity / faintest))
  if (light.type === 'point') return { kind: 'point', id, position, color, candela: intensity, range }
  if (light.type !== 'spot')
    throw fault('gltfLight', [...path, index, 'type'], 'Unknown light type.', { type: light.type })
  return {
    kind: 'spot',
    id,
    position,
    direction,
    color,
    candela: intensity,
    range,
    inner: light.spot?.innerConeAngle ?? 0,
    outer: light.spot?.outerConeAngle ?? Math.PI / 4,
  }
}

function imageType(data: Uint8Array, path: (string | number)[]): string {
  if (data[0] === 0x89 && data[1] === 0x50) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  throw fault('gltfImage', path, 'The image is neither PNG nor JPEG.')
}
async function decodeInBrowser(data: Uint8Array, type: string): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined')
    throw fault('gltfImage', ['images'], 'This environment has no image decoder. Pass `decode`.')
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type }), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  })
  const { width, height } = bitmap
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) throw fault('gltfImage', ['images'], 'The browser could not decode the image.')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const { data: pixels } = context.getImageData(0, 0, width, height)
  return { width, height, pixels: new Uint8Array(pixels.buffer) }
}
