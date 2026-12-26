import type { Capabilities, Id, Input, InputValue, Resource, Texture } from '../ir/types'
import { fail } from '../ir/fault'
import type { ExternalSizes, ResourceSize, SurfaceSizes } from './types'

type TextureSize = Extract<ResourceSize, { kind: 'texture' }>
export type Inputs = Readonly<Record<Id, InputValue>>

/** Whether a texture has a third dimension that mips shrink too. */
export const isVolume = (texture: Texture): boolean => texture.shape === '3d'
/** Whether passes can write single layers of a texture. */
export const isLayered = (texture: Texture): boolean =>
  texture.shape === '2d-array' || texture.shape === 'cube' || texture.shape === '3d'

const fullChain = (size: number) => Math.floor(Math.log2(size)) + 1

/** Reads a number that a document may leave to the host. Throws when the host did not supply it. */
export function amount(
  value: number | Input,
  inputs: Inputs,
  path: readonly (string | number)[],
): number {
  const found = typeof value === 'number' ? value : required(value.id, inputs, path)
  if (typeof found !== 'number' || !Number.isInteger(found) || found < 0)
    fail(
      'input',
      path,
      `${typeof value === 'number' ? 'A count' : `Input ${value.id}`} must be a whole number of at least 0`,
      { input: typeof value === 'number' ? null : value.id, value: String(found) },
      'runtime',
    )
  return found
}
/** Reads an input and throws when the host did not supply it. */
export function required(id: Id, inputs: Inputs, path: readonly (string | number)[]): InputValue {
  const value = Object.hasOwn(inputs, id) ? inputs[id] : undefined
  if (value === undefined)
    fail('missingInput', path, `The host did not supply the input ${id}`, { input: id }, 'runtime')
  return value
}

/** Works out the size of the wanted resources, or of all, for one pair of surface sizes. Whatever
 * is relative to an external texture follows its actual size, when `external` has it. The caller
 * has checked that relative sizes do not refer to each other in a ring. */
export function resourceSizes(
  resources: ReadonlyMap<Id, Resource>,
  surface: SurfaceSizes,
  inputs: Inputs,
  wanted: Iterable<Resource> = resources.values(),
  external: ExternalSizes = {},
): Record<Id, ResourceSize> {
  const sizes: Record<Id, ResourceSize> = {}
  const measure = (texture: Texture): TextureSize => {
    const known = sizes[texture.id]
    if (known?.kind === 'texture') return known
    const { size } = texture
    let width: number
    let height: number
    let depth = size.depth ?? 1
    const actual = Object.hasOwn(external, texture.id) ? external[texture.id] : undefined
    if (actual) {
      ;({ width, height, depth } = actual)
      if (![width, height, depth].every((edge) => Number.isInteger(edge) && edge > 0))
        fail(
          'externalSize',
          ['resources', texture.id, 'size'],
          `The host gives ${texture.id} the size ${width} x ${height} x ${depth}, but sizes are whole numbers above 0`,
          { resource: texture.id, size: [width, height, depth].map(String) },
          'runtime',
        )
    } else if (size.kind === 'fixed') ({ width, height } = size)
    else {
      let base: readonly [number, number]
      if (size.to === 'render' || size.to === 'output') base = surface[size.to]
      else {
        const other = measure(resources.get(size.to) as Texture)
        base = [other.width, other.height]
        if (texture.shape === '3d' && size.depth === undefined) depth = other.depth
      }
      const [numerator, denominator] = size.scale
      // Integers only: 150 * 0.34 in floating point rounds up to 52 instead of 51.
      width = Math.max(1, Math.ceil((base[0] * numerator) / denominator))
      height = Math.max(1, Math.ceil((base[1] * numerator) / denominator))
    }
    if (texture.shape === 'cube') depth = 6
    const chain = fullChain(Math.max(width, height, isVolume(texture) ? depth : 1))
    const mips = texture.mips === 'full' ? chain : Math.min(texture.mips ?? 1, chain)
    return (sizes[texture.id] = { kind: 'texture', width, height, depth, mips })
  }
  for (const resource of wanted)
    if (resource.kind === 'texture') measure(resource)
    else
      sizes[resource.id] = {
        kind: 'buffer',
        count: Math.max(1, amount(resource.count, inputs, ['resources', resource.id, 'count'])),
      }
  return sizes
}

/** Width, height and depth of one mip. Layers do not shrink; slices of a volume do. */
export function mipExtent(
  texture: Texture,
  size: TextureSize,
  mip: number,
): readonly [width: number, height: number, depth: number] {
  const at = (value: number) => Math.max(1, value >> mip)
  return [at(size.width), at(size.height), isVolume(texture) ? at(size.depth) : size.depth]
}

/** Rejects a texture that the device cannot allocate. */
export function checkSize(texture: Texture, size: TextureSize, capabilities: Capabilities): void {
  const { limits } = capabilities
  const edge = isVolume(texture) ? limits.textureSize3d : limits.textureSize
  const depth = isVolume(texture) ? limits.textureSize3d : limits.textureLayers
  if (size.width > edge || size.height > edge || size.depth > depth)
    fail(
      'textureSize',
      ['resources', texture.id, 'size'],
      `${texture.id} would be ${size.width} x ${size.height} x ${size.depth}, but ${capabilities.backend} allows ${edge} x ${edge} x ${depth}`,
      { resource: texture.id, size: [size.width, size.height, size.depth], limit: [edge, edge, depth] },
    )
}
