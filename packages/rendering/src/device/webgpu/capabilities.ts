import type { Capabilities, Capability, Format } from '../../ir/types'

type FeatureSet = Readonly<{ has(name: string): boolean }>

/** Optional features the package has a use for. Each one either adds a capability or changes
 * what a format can do; anything else stays off, so that no shader depends on it by accident. */
export const optionalFeatures = [
  'timestamp-query',
  'float32-filterable',
  'float32-blendable',
  'shader-f16',
  'subgroups',
  'texture-formats-tier1',
] as const satisfies readonly GPUFeatureName[]

/** Limits raised to what the adapter offers. A device that asks for nothing gets the
 * defaults of the specification, e.g. 32 bytes of colour per pixel on any GPU. */
export const raisedLimits = [
  'maxTextureDimension2D',
  'maxTextureDimension3D',
  'maxTextureArrayLayers',
  'maxSampledTexturesPerShaderStage',
  'maxSamplersPerShaderStage',
  'maxStorageBuffersPerShaderStage',
  'maxStorageTexturesPerShaderStage',
  'maxUniformBufferBindingSize',
  'maxStorageBufferBindingSize',
  'maxBufferSize',
  'maxVertexBuffers',
  'maxVertexAttributes',
  'maxVertexBufferArrayStride',
  'maxInterStageShaderVariables',
  'maxColorAttachments',
  'maxColorAttachmentBytesPerSample',
  'maxComputeWorkgroupStorageSize',
  'maxComputeInvocationsPerWorkgroup',
  'maxComputeWorkgroupSizeX',
  'maxComputeWorkgroupSizeY',
  'maxComputeWorkgroupSizeZ',
  'maxComputeWorkgroupsPerDimension',
] as const satisfies readonly (keyof GPUSupportedLimits)[]

export type ReportedLimits = Pick<
  GPUSupportedLimits,
  | 'maxTextureDimension2D'
  | 'maxTextureDimension3D'
  | 'maxTextureArrayLayers'
  | 'maxSampledTexturesPerShaderStage'
  | 'maxSamplersPerShaderStage'
  | 'maxStorageBuffersPerShaderStage'
  | 'maxStorageTexturesPerShaderStage'
  | 'maxUniformBufferBindingSize'
  | 'maxStorageBufferBindingSize'
  | 'maxBufferSize'
  | 'maxColorAttachments'
  | 'maxColorAttachmentBytesPerSample'
>

/** Lists what a WebGPU device with these features and limits can do. */
export function describeCapabilities(features: FeatureSet, limits: ReportedLimits): Capabilities {
  const filter = features.has('float32-filterable')
  const blend = features.has('float32-blendable')
  const tier1 = features.has('texture-formats-tier1')
  const color = { render: true, blend: true, filter: true, store: true }
  const small = { ...color, store: tier1 }
  const wide = { render: true, blend, filter, store: true }
  const integer = { render: true, blend: false, filter: false, store: true }
  // Depth can be compared with a linear filter, but its values cannot be averaged.
  const depth = { render: true, blend: false, filter: false, store: false }
  const formats: Record<Format, typeof color> = {
    r8unorm: small,
    rg8unorm: small,
    rgba8unorm: color,
    'rgba8unorm-srgb': { ...color, store: false },
    rgb10a2unorm: small,
    r16float: small,
    rg16float: small,
    rgba16float: color,
    r32float: wide,
    rg32float: wide,
    rgba32float: wide,
    r32uint: integer,
    rg32uint: integer,
    rgba32uint: integer,
    rgba8uint: integer,
    depth32float: depth,
    depth16unorm: depth,
  }
  // `multiDraw` is absent: an indirect draw runs one command per record here.
  const optional: readonly (readonly [Capability, boolean])[] = [
    ['timestamps', features.has('timestamp-query')],
    ['floatFilter', filter],
    ['floatBlend', blend],
    ['shaderF16', features.has('shader-f16')],
    ['subgroups', features.has('subgroups')],
  ]
  return {
    backend: 'webgpu',
    supports: [
      'compute',
      'storageWrite',
      'indirect',
      'reversedDepth',
      ...optional.filter(([, present]) => present).map(([name]) => name),
    ],
    limits: {
      textureSize: limits.maxTextureDimension2D,
      textureSize3d: limits.maxTextureDimension3D,
      textureLayers: limits.maxTextureArrayLayers,
      sampledTextures: limits.maxSampledTexturesPerShaderStage,
      samplers: limits.maxSamplersPerShaderStage,
      storageBuffers: limits.maxStorageBuffersPerShaderStage,
      storageTextures: limits.maxStorageTexturesPerShaderStage,
      uniformBytes: limits.maxUniformBufferBindingSize,
      storageBytes: Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize),
      colorAttachments: limits.maxColorAttachments,
      colorBytes: limits.maxColorAttachmentBytesPerSample,
    },
    formats,
  }
}
