import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Capabilities } from '../src/ir/types'
import type { Binding } from '../src/shader/types'
import type {
  Bound,
  Device,
  PipelineDescription,
  RasterWork,
  TextureDescription,
} from '../src/device/types'
import { createRecordingDevice, recordingCapabilities } from '../src/device/recording'
import {
  DeviceFault,
  decodePixels,
  fromHalf,
  fullMips,
  measuredFrame,
  mipSize,
  samplerClass,
  targetBytes,
  textureBytes,
  unionLength,
} from '../src/device/shared'
import { describeCapabilities } from '../src/device/webgpu'
import { fullscreen, uniforms, wgslProgram } from './wgsl-program'

const texture = (change: Partial<TextureDescription> = {}): TextureDescription => ({
  label: 'target',
  format: 'rgba16float',
  shape: '2d',
  width: 8,
  height: 4,
  depth: 1,
  mips: 1,
  store: false,
  render: true,
  ...change,
})
const viewport = { x: 0, y: 0, width: 8, height: 4 }
const layout = {
  size: 32,
  fields: [
    { name: 'tint', type: 'vec3f', offset: 0, size: 12 },
    { name: 'count', type: 'u32', offset: 12, size: 4 },
    { name: 'shift', type: 'vec2i', offset: 16, size: 8 },
  ],
} as const
const source: Binding = {
  kind: 'texture',
  name: 'source',
  read: 0,
  copy: 'current',
  shape: '2d',
  sample: 'float',
}
const raster = (
  bindings: readonly Binding[] = [],
  change: Partial<PipelineDescription> = {},
): PipelineDescription => ({
  program: wgslProgram('fill', ['vertex', 'fragment'], bindings, fullscreen),
  targets: [{ format: 'rgba16float' }],
  raster: { cull: 'none', topology: 'triangles', vertices: [] },
  ...change,
})
const pass = (
  device: Device,
  pipeline: RasterWork['batches'][number]['pipeline'],
  target = device.createTexture(texture()),
  bindings: readonly (Bound | null)[] = [],
): RasterWork => ({
  label: 'pass',
  colors: [{ texture: target, mip: 0, layer: 0, load: 'clear', clear: [0, 0, 0, 1] }],
  viewport,
  batches: [{ pipeline, bindings, vertices: [], draw: { kind: 'vertices', count: 3, instances: 1 } }],
})

/** Checks the code and the path of a fault. */
const fault = (code: string, path?: readonly (string | number)[]) => (error: unknown) => {
  assert.ok(error instanceof DeviceFault, String(error))
  assert.equal(error.data.code, `render.${code}`)
  if (path) assert.deepEqual(error.data.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(error)), error.data)
  return true
}

test('A recorded frame is plain data that names resources and decodes uniforms', async () => {
  const device = createRecordingDevice()
  const pipeline = await device.createPipeline(raster([uniforms(layout), source]))
  const [target, input] = [
    device.createTexture(texture()),
    device.createTexture(texture({ label: 'input' })),
  ]
  device.clear()
  const bytes = new Uint8Array(32)
  new Float32Array(bytes.buffer).set([1, 0.5, 0.25])
  new Uint32Array(bytes.buffer)[3] = 7
  new Int32Array(bytes.buffer).set([-2, 3], 4)
  const encoder = device.begin(5)
  encoder.raster(
    pass(device, pipeline, target, [
      { kind: 'uniform', bytes },
      { kind: 'texture', texture: input },
    ]),
  )
  encoder.submit()

  assert.deepEqual(JSON.parse(JSON.stringify(device.commands)), device.commands)
  assert.deepEqual(
    device.commands.map((command) => command.kind),
    ['begin', 'raster', 'submit'],
  )
  const work = device.commands[1]
  assert.ok(work.kind === 'raster')
  assert.deepEqual(work.colors, [
    { texture: 'target#1', mip: 0, layer: 0, load: 'clear', clear: [0, 0, 0, 1] },
  ])
  const [values, sampled] = work.batches[0].bindings
  assert.ok(values.kind === 'uniform')
  assert.deepEqual(values.values, { tint: [1, 0.5, 0.25], count: [7], shift: [-2, 3] })
  assert.deepEqual(sampled, { name: 'source', kind: 'texture', texture: 'input#2' })
  assert.deepEqual(device.timing(), {
    frame: 5,
    gpu: null,
    passes: [{ label: 'pass', milliseconds: null, begin: 0, end: 0 }],
  })
})

test('Buffer reads return what was written and copied before them in the same frame', async () => {
  const device = createRecordingDevice()
  const description = { label: 'items', bytes: 16, words: 1, usage: ['storage'] as const }
  const [from, to] = [device.createBuffer(description), device.createBuffer(description)]
  device.writeBuffer(from, 4, new Uint32Array([7, 8]))
  const encoder = device.begin(0)
  encoder.copyBuffer(from, to, 12)
  const first = encoder.read(to)
  device.writeBuffer(to, 0, new Uint32Array([1, 1, 1, 1]))
  encoder.submit()
  assert.deepEqual(await first, {
    width: 4,
    height: 1,
    channels: 1,
    data: new Uint32Array([0, 7, 8, 0]),
  })
})

test('A test can supply the pixels that a shader would have made', async () => {
  const device = createRecordingDevice({
    read: (from, { width, height }) =>
      typeof from === 'string'
        ? undefined
        : { width, height, channels: 4, data: new Float32Array(width * height * 4).fill(from.mip) },
  })
  const target = device.createTexture(texture({ mips: 3 }))
  const encoder = device.begin(0)
  const pixels = encoder.read({ texture: target, mip: 2, layer: 0 })
  encoder.submit()
  assert.deepEqual((await pixels).data, new Float32Array(8).fill(2))
})

test('Textures that a device cannot hold are rejected with the field at fault', () => {
  const device = createRecordingDevice()
  const cases = [
    [{ width: 0 }, 'textureSize', 'size'],
    [{ width: 9000 }, 'textureSize', 'size'],
    [{ depth: 2 }, 'textureShape', 'depth'],
    [{ shape: 'cube', width: 4, depth: 6, height: 8 }, 'textureShape', 'depth'],
    [{ mips: 5 }, 'textureMips', 'mips'],
    [{ format: 'rgba8unorm-srgb', store: true }, 'formatUsage', 'format'],
    [{ format: 'depth32float', shape: '3d', depth: 2 }, 'textureShape', 'shape'],
    [{ format: 'bgra8unorm' as never }, 'format', 'format'],
  ] as const
  for (const [change, code, field] of cases)
    assert.throws(() => device.createTexture(texture(change)), fault(code, ['target', field]))
  assert.deepEqual(device.live, [])
})

test('Uploads must match their region and stay inside the resource', () => {
  const device = createRecordingDevice()
  const target = device.createTexture(texture({ format: 'rg8unorm', mips: 2 }))
  const to = { texture: target, mip: 1, layer: 0 }
  const region = { x: 0, y: 0, width: 4, height: 2 }
  device.writeTexture(to, region, new Uint8Array(16))
  assert.throws(() => device.writeTexture(to, region, new Uint8Array(17)), fault('uploadSize'))
  assert.throws(() => device.writeTexture(to, { ...region, x: 1 }, new Uint8Array(16)), fault('region'))
  assert.throws(() => device.writeTexture({ ...to, mip: 2 }, region, new Uint8Array(16)), fault('mip'))
  assert.throws(
    () => device.writeTexture({ ...to, layer: 1 }, region, new Uint8Array(16)),
    fault('layer'),
  )
  const depth = device.createTexture(texture({ format: 'depth32float' }))
  assert.throws(
    () => device.writeTexture({ texture: depth, mip: 0, layer: 0 }, viewport, new Float32Array(32)),
    fault('depthUpload'),
  )
  const buffer = device.createBuffer({ label: 'items', bytes: 8, words: 1, usage: ['vertex'] })
  assert.throws(() => device.writeBuffer(buffer, 2, new Uint32Array(1)), fault('uploadRange'))
  assert.throws(() => device.writeBuffer(buffer, 4, new Uint32Array(2)), fault('uploadRange'))
})

test('Pipelines are checked against what the device supports', async () => {
  const core: Capabilities = { ...describeCapabilities(new Set<string>(), limits()), backend: 'core' }
  const device = createRecordingDevice({ capabilities: core })
  const reject = (description: PipelineDescription, code: string) =>
    assert.rejects(device.createPipeline(description), fault(code))
  await reject(raster([], { targets: [{ format: 'r32float', blend: 'add' }] }), 'blend')
  await reject(raster([], { targets: Array(5).fill({ format: 'rgba16float' }) }), 'targetBytes')
  await reject(raster([], { targets: Array(9).fill({ format: 'r8unorm' }) }), 'targetCount')
  await reject(raster(Array(17).fill(source)), 'bindingCount')
  await reject(raster([], { raster: undefined }), 'pipelineStages')
  await reject(
    raster([{ kind: 'sampler', name: 's', sampler: { anisotropy: 4, mip: 'nearest' } }]),
    'sampler',
  )
  await assert.rejects(
    createRecordingDevice({ language: 'glsl' }).createPipeline(raster()),
    fault('programLanguage'),
  )
  const attributes = [{ location: 0, offset: 4, type: 'vec3f' }]
  await reject(
    raster([], {
      raster: {
        cull: 'none',
        topology: 'triangles',
        vertices: [{ stride: 12, step: 'vertex', attributes }],
      },
    }),
    'vertexLayout',
  )
})

test('Bindings must fit the program in kind, format, shape and size', async () => {
  const device = createRecordingDevice({
    capabilities: describeCapabilities(new Set<string>(), limits()),
  })
  const pipeline = await device.createPipeline(raster([uniforms(layout), source, { kind: 'draw' }]))
  const encoder = device.begin(0)
  const uniform = { kind: 'uniform', bytes: new Uint8Array(32) } as const
  const sampled = (change: Partial<TextureDescription>) =>
    ({ kind: 'texture', texture: device.createTexture(texture(change)) }) as const
  const at = (i: number, name: string) => ['pass', 'batches', 0, 'bindings', i, name]
  const reject = (bindings: (Bound | null)[], code: string, path?: (string | number)[]) =>
    assert.throws(() => encoder.raster(pass(device, pipeline, undefined, bindings)), fault(code, path))
  encoder.raster(pass(device, pipeline, undefined, [uniform, sampled({}), null]))
  reject([uniform], 'bindings')
  reject([null, sampled({}), null], 'bindings', at(0, 'uniforms'))
  reject([uniform, uniform, null], 'bindings', at(1, 'source'))
  reject([{ kind: 'uniform', bytes: new Uint8Array(16) }, sampled({}), null], 'uniformSize')
  reject([uniform, sampled({ shape: '2d-array', depth: 2 }), null], 'textureShape')
  // Without the optional feature a 32-bit float texture must be declared unfilterable.
  reject([uniform, sampled({ format: 'r32float' }), null], 'sampleType', at(1, 'source'))
  reject([uniform, sampled({}), uniform], 'bindings')
})

test('A pass may not read what it writes, except for another mip', async () => {
  const device = createRecordingDevice()
  const pipeline = await device.createPipeline(raster([source]))
  const target = device.createTexture(texture({ mips: 2 }))
  const encoder = device.begin(0)
  const work = pass(device, pipeline, target, [{ kind: 'texture', texture: target }])
  assert.throws(() => encoder.raster(work), fault('feedback', ['pass', 'batches', 0, 'bindings', 0]))
  encoder.raster({
    ...work,
    colors: [{ ...work.colors[0], mip: 1 }],
    batches: [{ ...work.batches[0], bindings: [{ kind: 'texture', texture: target, mip: 0 }] }],
  })
})

test('Draws are checked against their targets and buffers', async () => {
  const device = createRecordingDevice()
  const pipeline = await device.createPipeline(raster())
  const work = pass(device, pipeline)
  const encoder = device.begin(0)
  const reject = (change: Partial<RasterWork>, code: string) =>
    assert.throws(() => encoder.raster({ ...work, ...change }), fault(code))
  const color = (change: Partial<TextureDescription>) => ({
    ...work.colors[0],
    texture: device.createTexture(texture(change)),
  })
  reject({ colors: [color({ format: 'rgba8unorm' })] }, 'targetFormat')
  reject({ colors: [work.colors[0], color({ width: 4 })] }, 'targetSize')
  reject({ colors: [color({ render: false })] }, 'formatUsage')
  reject({ colors: [work.colors[0], work.colors[0]] }, 'feedback')
  reject({ colors: [] }, 'targetCount')
  reject({ scissor: { x: 4, y: 0, width: 8, height: 1 } }, 'region')
  const args = device.createBuffer({ label: 'args', bytes: 40, words: 5, usage: ['indirect'] })
  const indices = device.createBuffer({ label: 'indices', bytes: 12, words: 1, usage: ['index'] })
  const batch = work.batches[0]
  const indirect = { kind: 'indirect', args, first: 0, count: 2, indexed: true } as const
  encoder.raster({ ...work, batches: [{ ...batch, indices, draw: indirect }] })
  reject({ batches: [{ ...batch, indices, draw: { ...indirect, first: 1 } }] }, 'draw')
  reject({ batches: [{ ...batch, draw: indirect }] }, 'indices')
  reject({ batches: [{ ...batch, indices: args, draw: indirect }] }, 'bufferUsage')
})

test('Released, foreign and lost handles are refused', async () => {
  const device = createRecordingDevice()
  const pipeline = await device.createPipeline(raster())
  const work = pass(device, pipeline)
  const target = work.colors[0].texture
  const encoder = device.begin(0)
  const other = createRecordingDevice()
  assert.throws(
    () => encoder.raster(pass(device, pipeline, other.createTexture(texture()))),
    fault('foreignHandle'),
  )
  device.release(target)
  device.release(target)
  assert.throws(() => encoder.raster(work), fault('released'))
  assert.deepEqual(device.live, ['fill#0'])

  const pending = encoder.read({ texture: device.createTexture(texture()), mip: 0, layer: 0 })
  device.lose('unplugged')
  assert.equal(await device.lost, 'unplugged')
  await assert.rejects(pending, fault('deviceLost'))
  assert.throws(() => device.begin(1), fault('deviceLost'))
})

test('A frame that was never submitted is dropped when the next one begins', async () => {
  const device = createRecordingDevice()
  const target = device.createTexture(texture())
  const first = device.begin(0)
  const pixels = first.read({ texture: target, mip: 0, layer: 0 })
  const second = device.begin(1)
  await assert.rejects(pixels, fault('frameDropped'))
  assert.throws(() => first.submit(), fault('encoderClosed'))
  second.submit()
  assert.throws(() => second.submit(), fault('encoderClosed'))
})

test('Only display encoded textures reach the canvas', () => {
  const device = createRecordingDevice()
  const encoder = device.begin(0)
  encoder.present(device.createTexture(texture({ format: 'rgba8unorm' })))
  for (const format of ['rgba8unorm-srgb', 'r32uint', 'depth32float'] as const)
    assert.throws(
      () => encoder.present(device.createTexture(texture({ format }))),
      fault('presentFormat'),
    )
  const offscreen = createRecordingDevice({ surface: false })
  assert.throws(
    () => offscreen.begin(0).present(offscreen.createTexture(texture({ format: 'rgba8unorm' }))),
    fault('surface'),
  )
})

test('Capabilities follow the features that were granted', () => {
  const none = describeCapabilities(new Set<string>(), limits())
  assert.deepEqual(none.supports, ['compute', 'storageWrite', 'indirect', 'reversedDepth'])
  assert.deepEqual(none.formats.r32float, { render: true, blend: false, filter: false, store: true })
  assert.equal(none.formats.rg16float!.store, false)
  const all = describeCapabilities(
    new Set<string>(['float32-filterable', 'texture-formats-tier1', 'timestamp-query']),
    limits(),
  )
  assert.ok(all.supports.includes('timestamps') && all.supports.includes('floatFilter'))
  assert.deepEqual(all.formats.r32float, { render: true, blend: false, filter: true, store: true })
  assert.equal(all.formats.rg16float!.store, true)
})

test('Texture sizes round down per mip and count every layer', () => {
  const volume = texture({ shape: '3d', width: 9, height: 5, depth: 4, mips: 4 })
  assert.equal(fullMips(volume), 4)
  assert.deepEqual(
    [0, 1, 2, 3].map((mip) => mipSize(volume, mip)),
    [
      [9, 5, 4],
      [4, 2, 2],
      [2, 1, 1],
      [1, 1, 1],
    ],
  )
  assert.equal(textureBytes(volume), (180 + 16 + 2 + 1) * 8)
  assert.equal(textureBytes(texture({ shape: '2d-array', depth: 3, format: 'r8unorm' })), 96)
  assert.equal(targetBytes(['r8unorm', 'r32float', 'rgba8unorm']), 16)
})

test('Texels are decoded the way a shader reads them', () => {
  assert.equal(fromHalf(0x3c00), 1)
  assert.equal(fromHalf(0xc000), -2)
  assert.equal(fromHalf(0x0001), 2 ** -24)
  assert.equal(fromHalf(0x7bff), 65504)
  assert.equal(fromHalf(0x7c00), Infinity)
  assert.ok(Number.isNaN(fromHalf(0x7e00)))
  const srgb = decodePixels('rgba8unorm-srgb', new Uint8Array([255, 0, 188, 51]), 1, 1)
  assert.ok(Math.abs(srgb.data[2] - 0.5029) < 1e-4)
  assert.ok(Math.abs(srgb.data[3] - 0.2) < 1e-6)
  // Two rows of one texel, padded to four bytes.
  assert.deepEqual(
    decodePixels('rg8unorm', new Uint8Array([255, 0, 9, 9, 0, 255]), 1, 2, 4).data,
    new Float32Array([1, 0, 0, 1, 0, 1, 0, 1]),
  )
  const packed = new Uint8Array(new Uint32Array([(2 << 30) | (1023 << 20) | 1023]).buffer)
  assert.deepEqual(decodePixels('rgb10a2unorm', packed, 1, 1).data, new Float32Array([1, 0, 1, 2 / 3]))
  assert.equal(decodePixels('depth16unorm', new Uint8Array([255, 255]), 1, 1).channels, 1)
})

test('Overlapping passes are merged and impossible timings are refused', () => {
  assert.equal(
    unionLength([
      { begin: 4, end: 6 },
      { begin: 0, end: 3 },
      { begin: 1, end: 2 },
    ]),
    5,
  )
  const frame = measuredFrame(3, ['a', 'b'], [1000000n, 3000000n, 2000000n, 5000000n], 6)
  assert.deepEqual(frame, {
    frame: 3,
    gpu: 4,
    passes: [
      { label: 'a', milliseconds: 2, begin: 0, end: 2 },
      { label: 'b', milliseconds: 3, begin: 1, end: 4 },
    ],
  })
  assert.equal(measuredFrame(3, ['a'], [5n, 4n], 6), null)
  assert.equal(measuredFrame(3, ['a'], [0n, 4n], 6), null)
  assert.equal(measuredFrame(3, ['a'], [1n, 9000001n], 6), null)
  assert.equal(measuredFrame(3, ['a', 'b'], [1n, 1000001n], 6)!.gpu, null)
  // A pass that drew nothing has no readings, and the others still count.
  const some = measuredFrame(3, ['a', 'b'], [0n, 0n, 2000000n, 5000000n], 6, undefined, new Set([0]))!
  assert.equal(some.gpu, 3)
  assert.deepEqual(
    some.passes.map((item) => item.milliseconds),
    [null, 3],
  )
})

test('A sampler without a filter setting is a linear one', () => {
  assert.equal(samplerClass({}), 'filter')
  assert.equal(samplerClass({ filter: 'nearest' }), 'point')
  assert.equal(samplerClass({ filter: 'nearest', mip: 'linear' }), 'filter')
  assert.equal(samplerClass({ compare: 'greater' }), 'compare')
})

function limits() {
  const { limits: known } = recordingCapabilities
  return {
    maxTextureDimension2D: known.textureSize,
    maxTextureDimension3D: known.textureSize3d,
    maxTextureArrayLayers: known.textureLayers,
    maxSampledTexturesPerShaderStage: known.sampledTextures,
    maxSamplersPerShaderStage: known.samplers,
    maxStorageBuffersPerShaderStage: known.storageBuffers,
    maxStorageTexturesPerShaderStage: known.storageTextures,
    maxUniformBufferBindingSize: known.uniformBytes,
    maxStorageBufferBindingSize: known.storageBytes,
    maxBufferSize: known.storageBytes,
    maxColorAttachments: known.colorAttachments,
    maxColorAttachmentBytesPerSample: known.colorBytes,
  }
}
