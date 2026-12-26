import type { Format } from '../../ir/types'

type Name = keyof WebGL2RenderingContext

/** Internal format, then format and type of tightly packed texels. */
export const glFormats: Readonly<Record<Format, readonly [internal: Name, format: Name, type: Name]>> = {
  r8unorm: ['R8', 'RED', 'UNSIGNED_BYTE'],
  rg8unorm: ['RG8', 'RG', 'UNSIGNED_BYTE'],
  rgba8unorm: ['RGBA8', 'RGBA', 'UNSIGNED_BYTE'],
  'rgba8unorm-srgb': ['SRGB8_ALPHA8', 'RGBA', 'UNSIGNED_BYTE'],
  rgb10a2unorm: ['RGB10_A2', 'RGBA', 'UNSIGNED_INT_2_10_10_10_REV'],
  r16float: ['R16F', 'RED', 'HALF_FLOAT'],
  rg16float: ['RG16F', 'RG', 'HALF_FLOAT'],
  rgba16float: ['RGBA16F', 'RGBA', 'HALF_FLOAT'],
  r32float: ['R32F', 'RED', 'FLOAT'],
  rg32float: ['RG32F', 'RG', 'FLOAT'],
  rgba32float: ['RGBA32F', 'RGBA', 'FLOAT'],
  r32uint: ['R32UI', 'RED_INTEGER', 'UNSIGNED_INT'],
  rg32uint: ['RG32UI', 'RG_INTEGER', 'UNSIGNED_INT'],
  rgba32uint: ['RGBA32UI', 'RGBA_INTEGER', 'UNSIGNED_INT'],
  rgba8uint: ['RGBA8UI', 'RGBA_INTEGER', 'UNSIGNED_BYTE'],
  depth32float: ['DEPTH_COMPONENT32F', 'DEPTH_COMPONENT', 'FLOAT'],
  depth16unorm: ['DEPTH_COMPONENT16', 'DEPTH_COMPONENT', 'UNSIGNED_SHORT'],
}

const arrays: Partial<
  Record<Name, typeof Uint8Array | typeof Uint16Array | typeof Uint32Array | typeof Float32Array>
> = {
  UNSIGNED_BYTE: Uint8Array,
  HALF_FLOAT: Uint16Array,
  UNSIGNED_INT: Uint32Array,
  UNSIGNED_INT_2_10_10_10_REV: Uint32Array,
  FLOAT: Float32Array,
}

/** Reinterprets the bytes of any view as the one array type that WebGL accepts here. */
export function elements(data: ArrayBufferView, type: Name) {
  const Type = arrays[type]!
  const length = data.byteLength / Type.BYTES_PER_ELEMENT
  if (data.byteOffset % Type.BYTES_PER_ELEMENT === 0)
    return new Type(data.buffer as ArrayBuffer, data.byteOffset, length)
  return new Type(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer)
}
