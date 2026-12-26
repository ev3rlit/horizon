import { formatInfo } from './formats'
import type { TextureDescription } from '../types'

/** Rounds up to a multiple of `alignment`. */
export const alignTo = (value: number, alignment: number): number =>
  Math.ceil(value / alignment) * alignment

/** Width, height and depth (or layer count) of one mip of a texture. */
export function mipSize(
  texture: Pick<TextureDescription, 'shape' | 'width' | 'height' | 'depth'>,
  mip: number,
): readonly [width: number, height: number, depth: number] {
  const at = (size: number) => Math.max(1, Math.floor(size / 2 ** mip))
  return [
    at(texture.width),
    at(texture.height),
    texture.shape === '3d' ? at(texture.depth) : texture.depth,
  ]
}

/** Number of mips from the full size down to one texel. */
export function fullMips(
  texture: Pick<TextureDescription, 'shape' | 'width' | 'height' | 'depth'>,
): number {
  const size = Math.max(texture.width, texture.height, texture.shape === '3d' ? texture.depth : 1)
  return Math.floor(Math.log2(size)) + 1
}

/** Bytes of all texels of a texture. Real residency may differ; no API reveals it. */
export function textureBytes(texture: TextureDescription): number {
  let texels = 0
  for (let mip = 0; mip < texture.mips; mip++) {
    const [width, height, depth] = mipSize(texture, mip)
    texels += width * height * depth
  }
  return texels * formatInfo[texture.format].bytes
}
