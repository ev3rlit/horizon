import type { Capabilities, Format } from '../../ir/types'

export type FormatInfo = Readonly<{
  /** Bytes of one tightly packed texel. */
  bytes: number
  channels: 1 | 2 | 4
  kind: 'float' | 'uint' | 'depth'
  encoding: 'unorm8' | 'srgb8' | 'unorm10a2' | 'half' | 'float' | 'uint8' | 'uint32' | 'unorm16'
  /** What one texel costs in the attachment budget `colorBytes`, and its alignment there. */
  target: readonly [cost: number, align: number]
}>

/** Facts about every texture format that hold on every device. */
export const formatInfo: Readonly<Record<Format, FormatInfo>> = {
  r8unorm: { bytes: 1, channels: 1, kind: 'float', encoding: 'unorm8', target: [1, 1] },
  rg8unorm: { bytes: 2, channels: 2, kind: 'float', encoding: 'unorm8', target: [2, 1] },
  rgba8unorm: { bytes: 4, channels: 4, kind: 'float', encoding: 'unorm8', target: [8, 1] },
  'rgba8unorm-srgb': { bytes: 4, channels: 4, kind: 'float', encoding: 'srgb8', target: [8, 1] },
  rgb10a2unorm: { bytes: 4, channels: 4, kind: 'float', encoding: 'unorm10a2', target: [8, 4] },
  r16float: { bytes: 2, channels: 1, kind: 'float', encoding: 'half', target: [2, 2] },
  rg16float: { bytes: 4, channels: 2, kind: 'float', encoding: 'half', target: [4, 2] },
  rgba16float: { bytes: 8, channels: 4, kind: 'float', encoding: 'half', target: [8, 2] },
  r32float: { bytes: 4, channels: 1, kind: 'float', encoding: 'float', target: [4, 4] },
  rg32float: { bytes: 8, channels: 2, kind: 'float', encoding: 'float', target: [8, 4] },
  rgba32float: { bytes: 16, channels: 4, kind: 'float', encoding: 'float', target: [16, 4] },
  r32uint: { bytes: 4, channels: 1, kind: 'uint', encoding: 'uint32', target: [4, 4] },
  rg32uint: { bytes: 8, channels: 2, kind: 'uint', encoding: 'uint32', target: [8, 4] },
  rgba32uint: { bytes: 16, channels: 4, kind: 'uint', encoding: 'uint32', target: [16, 4] },
  rgba8uint: { bytes: 4, channels: 4, kind: 'uint', encoding: 'uint8', target: [4, 1] },
  depth32float: { bytes: 4, channels: 1, kind: 'depth', encoding: 'float', target: [0, 1] },
  depth16unorm: { bytes: 2, channels: 1, kind: 'depth', encoding: 'unorm16', target: [0, 1] },
}

/** Tells whether a texture can be sampled with a linear filter on this device. */
export const filterable = (capabilities: Capabilities, format: Format): boolean =>
  capabilities.formats[format]?.filter === true

/** Adds up what colour targets cost per sample, in the way `limits.colorBytes` counts. */
export function targetBytes(formats: readonly Format[]): number {
  let bytes = 0
  for (const format of formats) {
    const [cost, align] = formatInfo[format].target
    bytes = Math.ceil(bytes / align) * align + cost
  }
  return bytes
}

/** Attribute types a vertex buffer can supply, with their size in bytes. */
export const attributeTypes = {
  f32: { base: 'float32', components: 1, bytes: 4 },
  vec2f: { base: 'float32', components: 2, bytes: 8 },
  vec3f: { base: 'float32', components: 3, bytes: 12 },
  vec4f: { base: 'float32', components: 4, bytes: 16 },
  i32: { base: 'sint32', components: 1, bytes: 4 },
  vec2i: { base: 'sint32', components: 2, bytes: 8 },
  vec3i: { base: 'sint32', components: 3, bytes: 12 },
  vec4i: { base: 'sint32', components: 4, bytes: 16 },
  u32: { base: 'uint32', components: 1, bytes: 4 },
  vec2u: { base: 'uint32', components: 2, bytes: 8 },
  vec3u: { base: 'uint32', components: 3, bytes: 12 },
  vec4u: { base: 'uint32', components: 4, bytes: 16 },
} as const
export type AttributeType = keyof typeof attributeTypes
