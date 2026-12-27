import { fault, type FaultPath } from '../ir/fault'
import type { Mesh, Surface, TextureData } from './types'

/** Extension factors the host has explicitly mapped to a full-detail material. */
export type GlbFinish = Readonly<{
  clearcoat?: Readonly<{ factor: number; roughness: number; normal?: true }>
  transmission?: number
}>

const coat = 'KHR_materials_clearcoat'
const glass = 'KHR_materials_transmission'
const light = 'KHR_materials_emissive_strength'
export const staticExtensions = [coat, glass, light] as const
type Extensions = Record<string, Record<string, unknown>>

function range(value: unknown, path: FaultPath, max = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max)
    throw fault('glbMaterial', path, 'The material value is outside the static profile.', { value })
  return value
}
function fields(object: unknown, allowed: string[], path: FaultPath) {
  if (!object || typeof object !== 'object' || Array.isArray(object))
    throw fault('glbMaterial', path, 'Expected a material definition.')
  for (const name of Object.keys(object))
    if (!allowed.includes(name))
      throw fault('glbMaterial', [...path, name], 'This property cannot be preserved by pbr-static@2.')
}

export function staticImages(
  textures: readonly TextureData[],
  encode: ((texture: TextureData) => Uint8Array) | undefined,
  append: (data: Uint8Array) => number,
) {
  const ids = new Map<string, number>()
  const sources = new Map(textures.map((t) => [t.id, t]))
  const images: { bufferView: number; mimeType: string; name: string }[] = []
  const extensions = new Set<string>()
  function texture(id: string | undefined) {
    if (id === undefined) return undefined
    const found = ids.get(id)
    if (found !== undefined) return { index: found }
    const source = sources.get(id)
    if (!source || !encode)
      throw fault(
        'glbImage',
        ['textures', id],
        'An embedded texture requires a PNG encoder and its pixels.',
      )
    const bytes = encode(source)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (
      bytes.length < 33 ||
      view.getUint32(0) !== 0x89504e47 ||
      view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 ||
      view.getUint32(12) !== 0x49484452 ||
      view.getUint32(16) !== source.width ||
      view.getUint32(20) !== source.height ||
      bytes[24] !== 8 ||
      bytes[25] !== 6
    )
      throw fault(
        'glbImage',
        ['textures', id],
        'The encoder must return an RGBA8 PNG of the original size.',
      )
    const index = images.push({ bufferView: append(bytes), mimeType: 'image/png', name: id }) - 1
    ids.set(id, index)
    return { index }
  }
  function definitions() {
    const names = [...extensions]
    return {
      ...(names.length > 0 && { extensionsUsed: names, extensionsRequired: names }),
      ...(images.length > 0 && { images, textures: images.map((_, source) => ({ source })) }),
    }
  }
  return { texture, extensions, definitions }
}

function usableUV(mesh: Pick<Mesh, 'uvs' | 'indices'>, path: FaultPath) {
  const { uvs, indices } = mesh
  if (!uvs) throw fault('glbMaterial', path, 'Textures require TEXCOORD_0.')
  for (let i = 0; i < indices.length; i += 3) {
    const a = 2 * indices[i],
      b = 2 * indices[i + 1],
      c = 2 * indices[i + 2]
    const determinant =
      (uvs[b] - uvs[a]) * (uvs[c + 1] - uvs[a + 1]) - (uvs[b + 1] - uvs[a + 1]) * (uvs[c] - uvs[a])
    if (!(Math.abs(determinant) > 1e-12))
      throw fault('glbMaterial', [...path, i / 3], 'Normal mapping requires nondegenerate UVs.')
  }
}

export function writeStaticMaterial(
  surface: Surface,
  mesh: Pick<Mesh, 'uvs' | 'indices'>,
  finish: GlbFinish,
  table: ReturnType<typeof staticImages>,
  path: FaultPath,
  thicknessLoss: () => void,
) {
  fields(finish, ['clearcoat', 'transmission'], path)
  const { clearcoat, transmission } = finish
  const { program, extra = [], textures = {}, emissive = [0, 0, 0] } = surface
  const { baseColor = [1, 1, 1, 1], metallic = 1, roughness = 1 } = surface
  const values = [...baseColor]
  fields(
    textures,
    ['baseColor', 'metallicRoughness', 'normal', 'occlusion', 'emissive'],
    [...path, 'textures'],
  )
  if (Object.values(textures).some((value) => value !== undefined) && !mesh.uvs)
    throw fault('glbMaterial', path, 'Textures require TEXCOORD_0.')
  if (textures.normal !== undefined) usableUV(mesh, [...path, 'textures', 'normal'])
  if (
    (surface.normalScale !== undefined && surface.normalScale !== 1 && !textures.normal) ||
    (surface.occlusion !== undefined && surface.occlusion !== 1 && !textures.occlusion)
  )
    throw fault('glbMaterial', path, 'A scale or occlusion strength needs its texture.')
  if (
    baseColor.length !== 4 ||
    baseColor[3] !== 1 ||
    surface.alphaCutoff !== undefined ||
    emissive.length !== 3
  )
    throw fault(
      'glbMaterial',
      path,
      'Expected opaque coverage, linear RGBA and three emission coefficients.',
    )
  values.forEach((v, i) => range(v, [...path, 'baseColor', i]))
  emissive.forEach((v, i) => range(v, [...path, 'emissive', i], Number.MAX_VALUE))
  const extensions: Extensions = {}
  const scale = Math.max(1, ...emissive)
  if (scale > 1) extensions[light] = { emissiveStrength: scale }
  const normalTexture = textures.normal
    ? { ...table.texture(textures.normal), scale: surface.normalScale ?? 1 }
    : undefined
  if (clearcoat !== undefined) {
    fields(clearcoat, ['factor', 'roughness', 'normal'], [...path, 'clearcoat'])
    if (
      transmission !== undefined ||
      !['standard', 'coat'].includes(program) ||
      (extra.length &&
        (extra.length !== 2 || extra[0] !== clearcoat.factor || extra[1] !== clearcoat.roughness))
    )
      throw fault('glbMaterial', [...path, 'clearcoat'], 'The program and clearcoat binding disagree.')
    if (clearcoat.normal !== undefined && (clearcoat.normal !== true || !normalTexture))
      throw fault(
        'glbMaterial',
        [...path, 'clearcoat', 'normal'],
        'The shared normal requires the base normal texture.',
      )
    extensions[coat] = {
      clearcoatFactor: range(clearcoat.factor, [...path, 'clearcoat', 'factor']),
      clearcoatRoughnessFactor: range(clearcoat.roughness, [...path, 'clearcoat', 'roughness']),
      ...(clearcoat.normal && { clearcoatNormalTexture: normalTexture }),
    }
  } else if (transmission !== undefined) {
    if (!['standard', 'glass'].includes(program) || metallic !== 0)
      throw fault(
        'glbMaterial',
        [...path, 'transmission'],
        'A transmissive sheet requires a dielectric program.',
      )
    extensions[glass] = { transmissionFactor: range(transmission, [...path, 'transmission']) }
    if (extra.length) {
      if (
        extra.length !== 8 ||
        extra[0] !== transmission ||
        extra[1] < 0 ||
        extra[2] !== 1.5 ||
        extra[3] !== 0 ||
        extra[7] !== 0 ||
        extra.slice(4, 7).some((x) => x < 0)
      )
        throw fault('glbMaterial', [...path, 'extra'], 'Expected a mapped optical sheet with IOR 1.5.')
      if (extra[1] > 0) {
        thicknessLoss()
        for (let i = 0; i < 3; i++) values[i] *= Math.exp(-extra[4 + i] * extra[1])
      }
    }
  } else if (!['standard', 'lit'].includes(program) || extra.length)
    throw fault(
      'glbMaterial',
      [...path, 'program'],
      'The program needs an explicit, supported static mapping.',
    )
  for (const name of Object.keys(extensions)) table.extensions.add(name)
  return {
    alphaMode: 'OPAQUE',
    doubleSided: transmission !== undefined,
    pbrMetallicRoughness: {
      baseColorFactor: values,
      metallicFactor: metallic,
      roughnessFactor: roughness,
      baseColorTexture: table.texture(textures.baseColor),
      metallicRoughnessTexture: table.texture(textures.metallicRoughness),
    },
    normalTexture,
    occlusionTexture: textures.occlusion
      ? { ...table.texture(textures.occlusion), strength: surface.occlusion ?? 1 }
      : undefined,
    emissiveTexture: table.texture(textures.emissive),
    emissiveFactor: emissive.map((v) => v / scale),
    ...(Object.keys(extensions).length > 0 && { extensions }),
  }
}

type EncodedFinish = Readonly<{
  extensions?: Readonly<Extensions>
  alphaMode?: string
  alphaCutoff?: number
  doubleSided?: boolean
  emissiveFactor?: readonly number[]
  normalTexture?: Readonly<{ index: number; texCoord?: number; scale?: number }>
  pbrMetallicRoughness?: Readonly<{ metallicFactor?: number; baseColorFactor?: readonly number[] }>
}>

export function readStaticMaterial(material: EncodedFinish, path: FaultPath) {
  const ext = material.extensions ?? {}
  const pbr = material.pbrMetallicRoughness
  const color = pbr?.baseColorFactor ?? [1, 1, 1, 1]
  const emission = material.emissiveFactor ?? [0, 0, 0]
  if (
    (material.alphaMode ?? 'OPAQUE') !== 'OPAQUE' ||
    material.alphaCutoff !== undefined ||
    color[3] !== 1 ||
    color.length !== 4 ||
    emission.length !== 3
  )
    throw fault(
      'gltfMaterial',
      path,
      'The static material profile requires opaque RGBA and three emission coefficients.',
    )
  color.forEach((v, i) => range(v, [...path, 'baseColorFactor', i]))
  emission.forEach((v, i) => range(v, [...path, 'emissiveFactor', i]))
  const at = [...path, 'extensions']
  fields(ext, [...staticExtensions], at)
  if (ext[light] !== undefined) {
    fields(ext[light], ['emissiveStrength'], [...at, light])
    range(ext[light].emissiveStrength, [...at, light, 'emissiveStrength'], Number.MAX_VALUE)
  }
  if (ext[coat] !== undefined) {
    const c = ext[coat]
    fields(c, ['clearcoatFactor', 'clearcoatRoughnessFactor', 'clearcoatNormalTexture'], [...at, coat])
    if (ext[glass] !== undefined)
      throw fault('gltfMaterial', at, 'Layered coatings on transmission are unsupported.')
    const normal = c.clearcoatNormalTexture as EncodedFinish['normalTexture']
    if (normal !== undefined) {
      fields(normal, ['index', 'scale', 'texCoord'], [...at, coat, 'clearcoatNormalTexture'])
      const base = material.normalTexture
      if (
        !base ||
        normal.index !== base.index ||
        (normal.texCoord ?? 0) !== 0 ||
        (normal.scale ?? 1) !== (base.scale ?? 1)
      )
        throw fault(
          'gltfMaterial',
          [...at, coat, 'clearcoatNormalTexture'],
          'Only the shared normal map is supported.',
        )
    }
    const factor = range(c.clearcoatFactor, [...at, coat, 'clearcoatFactor'])
    const roughness = range(c.clearcoatRoughnessFactor, [...at, coat, 'clearcoatRoughnessFactor'])
    return {
      program: 'coat',
      extra: [factor, roughness],
      finish: { clearcoat: { factor, roughness, ...(normal && { normal: true as const }) } },
    }
  }
  if (ext[glass] !== undefined) {
    fields(ext[glass], ['transmissionFactor'], [...at, glass])
    if (!material.doubleSided || pbr?.metallicFactor !== 0)
      throw fault(
        'gltfMaterial',
        [...at, glass],
        'The transmission profile requires a double-sided dielectric.',
      )
    const transmission = range(ext[glass].transmissionFactor, [...at, glass, 'transmissionFactor'])
    return { program: 'glass', extra: [transmission, 0, 1.5, 0, 0, 0, 0, 0], finish: { transmission } }
  }
  return { program: emission.some((v) => v > 0) ? 'lit' : 'standard', finish: {} }
}
