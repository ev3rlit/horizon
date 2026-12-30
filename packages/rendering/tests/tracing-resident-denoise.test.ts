import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeOf } from './host-kit'
import { bufferUsage } from '../src/device/webgpu/flags'
import { restore, type History } from '../src/tracing/denoise'
import { encodeDenoise, type ResidentInput } from '../src/tracing/denoise/resident'
import { encodeDenoiseGL } from '../src/tracing/denoise/resident-gl'
import { frameState, parameters } from '../src/tracing/denoise/resident-state'
import { type RawFilm } from '../src/tracing/types'

const dimensions = { width: 2582, height: 1080 }
const plan = { ...dimensions, frames: 8, iterations: 3 }
const noOp = () => {}

// Record only command arguments. No worker, canvas, adapter, readback,
// full-size mock allocation, or shader emulation is needed in these tests.
function recording() {
  const live = new Set<object>(),
    configs: number[][] = [],
    draws: string[] = []
  const compiles: string[] = []
  const resources: object[] = []
  const own = (props: object) => {
    const item = { ...props, destroy: () => assert(live.delete(item)) }
    live.add(item)
    resources.push(item)
    return item
  }
  const device = {
    features: new Set(),
    limits: {
      maxTextureDimension2D: 8192,
      maxTextureDimension3D: 2048,
      maxTextureArrayLayers: 256,
      maxSampledTexturesPerShaderStage: 16,
      maxSamplersPerShaderStage: 16,
      maxUniformBufferBindingSize: 65536,
      maxBufferSize: 2 ** 28,
      maxStorageBufferBindingSize: 2 ** 28,
      maxStorageBuffersPerShaderStage: 8,
      maxStorageTexturesPerShaderStage: 4,
      maxColorAttachments: 4,
      maxColorAttachmentBytesPerSample: 32,
    },
    createTexture: (desc: GPUTextureDescriptor) => {
      assert.deepEqual(desc.size, dimensions)
      assert.equal(desc.format, 'rgba32float')
      return own({
        createView() {
          return this
        },
      })
    },
    createBuffer: (desc: GPUBufferDescriptor) => own(desc),
    createShaderModule: (desc: GPUShaderModuleDescriptor) => compiles.push(desc.label!),
    createComputePipeline: noOp,
    createRenderPipeline: noOp,
    createBindGroupLayout: noOp,
    createPipelineLayout: noOp,
    createBindGroup: (desc: GPUBindGroupDescriptor) => desc.entries,
    queue: {
      writeBuffer: (_b: unknown, _offset: number, data: Float32Array | Uint8Array) => {
        if (data instanceof Float32Array) configs.push([...data])
        assert(data.byteLength <= 112, 'unexpected upload')
      },
    },
  } as unknown as GPUDevice
  const encoder = {
    beginComputePass: ({ label }: { label: string }) => ({
      setPipeline: noOp,
      setBindGroup: noOp,
      end: noOp,
      dispatchWorkgroups: (x: number, y: number) => {
        assert.deepEqual([x, y], [323, 135])
        draws.push(label)
      },
    }),
    beginRenderPass: ({ colorAttachments }: { colorAttachments: GPURenderPassColorAttachment[] }) => ({
      setPipeline: noOp,
      end: noOp,
      draw: () => draws.push('spatial'),
      setBindGroup: (_n: number, entries: GPUBindGroupEntry[]) => {
        assert.equal(entries.length, 6)
        for (const out of colorAttachments) assert(!entries.some((entry) => entry.resource === out.view))
      },
    }),
  } as unknown as GPUCommandEncoder
  const raw = () => ({ size: plan.width * plan.height * 64, usage: bufferUsage.storage }) as GPUBuffer
  const input: ResidentInput = { ...plan, guides: raw(), light: raw() }
  const encode = (options: Partial<ResidentInput> = {}) =>
    encodeDenoise(device, encoder, { ...input, ...options })
  return { encode, live, resources, compiles, draws, configs, input, device }
}

test('resident WebGPU records full-grid non-aliasing passes, retains the last good display and reuses leases', () => {
  const { encode, draws, configs, live, resources, compiles } = recording()
  const a = encode()
  assert.deepEqual(draws, [
    'trace.denoise.unpack',
    'trace.denoise.temporal',
    'spatial',
    'spatial',
    'spatial',
    'trace.denoise.resolve',
  ])
  assert.equal(configs[0][3], 0)
  const b = encode({ history: a.history, stationary: true })
  assert.equal(configs[1][3], 1)
  assert.equal(configs[1][8], 0, 'no frozen-view resolved history on transition')
  assert.notEqual(a.display, b.display)
  assert.notEqual(a.history.signal, b.history.signal)
  assert.equal(b.history.layers.size, plan.width * plan.height * 32)
  assert.equal(b.history.signal.size, plan.width * plan.height * 48)
  const count = resources.length
  b.dispose() // canceled after encoding, a is still published
  assert(live.has(a.history.identity))
  const c = encode({ history: a.history, cut: true, stationary: true })
  assert.equal(configs[2][3], 0)
  assert.equal(c.bytes, b.bytes)
  assert.equal(c.display, b.display)
  a.history.dispose()
  const d = encode({ history: c.history, stationary: true })
  assert.equal(configs[3][8], 1)
  assert.equal(d.display, a.display)
  assert.equal(resources.length, count)
  assert.equal(compiles.length, 4)
  c.dispose()
  c.history.dispose()
  d.dispose()
  assert.equal(live.size, 0)
})

test('same K permits changing or omitting filter passes, no history crosses views or policy revisions', () => {
  const first = recording(),
    second = recording()
  const a = first.encode({ iterations: 0 })
  assert.equal(first.draws.length, 3)
  const b = first.encode({ frames: 0, history: a.history })
  const c = second.encode({ history: b.history, stationary: true })
  assert.equal(second.configs[0][3], 0)
  const d = first.encode({ history: a.history, stationary: true, nativeResolve: true })
  assert.equal(first.configs[2][3], 0)
  assert.equal(first.configs[2][5], 1)
  for (const item of [a, b, c, d]) item.dispose()
  assert.equal(first.live.size + second.live.size, 0)
})

test('cuts, camera projection, policy and extent changes are applied before history reads', () => {
  const current = frameState(plan)
  const camera = { position: [1, 2, 3], rotation: [0, 0, 0, 1], near: 0.1, fov: Math.PI / 2 } as const
  const moving = { ...plan, prevCamera: camera }
  const projection = parameters(moving, current, current)
  assert.deepEqual(
    [...projection.slice(12)],
    [1, 2, 3, Math.fround(0.1), 1, 0, 0, 540, 0, 1, 0, 0, 0, 0, -1, 0],
  )
  assert.equal(projection[3], 1)
  const ortho = parameters(
    {
      ...plan,
      prevCamera: { ...camera, fov: undefined, projection: 'orthographic', far: 9, height: 4 },
    },
    current,
    current,
  )
  assert.deepEqual([ortho[19], ortho[23], ortho[27]], [270, 1, 9])
  for (const previous of [
    { ...current, frames: 6 },
    { ...current, width: 1920 },
    { ...current, nativeResolve: true },
  ])
    assert.equal(parameters(moving, current, previous)[3], 0)
  assert.equal(parameters({ ...moving, cut: true }, current, current)[3], 0)
  assert.equal(parameters(plan, current, current)[3], 0)
})

test('invalid native resolution, incomplete buffers, mask and budget fail before allocation', async () => {
  const { encode, resources, input, device } = recording()
  for (const options of [{ width: 1919 }, { height: 1079 }])
    assert.throws(() => encode(options), codeOf('render.trace.resolution'))
  for (const options of [{ frames: 33 }, { iterations: 6 }, { nativeResolve: true, frames: 0 }])
    assert.throws(() => encode(options), codeOf('render.trace.policy'))
  for (const options of [
    { light: input.guides },
    { guides: { size: 1 } as GPUBuffer },
    { reactive: new Uint8Array(1) },
  ])
    assert.throws(() => encode(options), codeOf('render.trace.guide'))
  Object.assign(device.limits, { maxStorageBufferBindingSize: 128 * 1024 * 1024 })
  assert.throws(() => encode(), codeOf('render.trace.capability'))
  assert.equal(resources.length, 0)
  const layers = Array.from({ length: 4 }, () => ({}))
  await assert.rejects(
    encodeDenoiseGL({} as WebGL2RenderingContext, { ...plan, guides: layers, light: layers }),
    codeOf('render.trace.guide'),
  )
})

// Synthetic sensor input for the CPU estimator only. This does not claim
// native scene coverage or hardware timing.
function line(): RawFilm {
  const n = 42
  const rgb = () => new Float32Array(n * 3)
  const plane = () => new Float32Array(n)
  const normal = rgb()
  for (let i = 0; i < n; i++) normal[3 * i + 2] = 1
  return {
    width: n,
    height: 1,
    key: 'line',
    spp: 1,
    motion: new Float32Array(n * 2),
    normal,
    depth: plane().fill(4),
    albedo: rgb(),
    roughness: plane(),
    instance: new Int32Array(n),
    material: new Int32Array(n),
    direct: rgb(),
    indirect: rgb(),
    emission: rgb(),
    varianceDirect: plane(),
    varianceIndirect: plane(),
  }
}

test('native resolve changes a single accepted weight, rejects changed emission and never accumulates twice', () => {
  const f = line()
  f.instance.fill(1, 20)
  let history: History | undefined
  const options = { frames: 8, stationary: true, nativeResolve: true }
  for (let i = 0; i < 7; i++) history = restore(f, { ...options, history }).history!
  assert.equal(history!.length[19], 2)
  assert.equal(history!.length[18], 7)
  f.direct.fill(1)
  f.emission.fill(3, 3 * 10, 3 * 11)
  const result = restore(f, { ...options, history })
  assert.equal(result.direct[3 * 18], 1 / 8)
  assert.equal(result.direct[3 * 19], 1 / 2)
  assert.equal(result.history!.length[10], 1)
  assert.equal(result.radiance[3 * 10], 4)
  assert.equal(restore(f, { frames: 8, history }).history!.length[18], 1)
  assert.throws(() => restore(f, { nativeResolve: true }), codeOf('render.trace.policy'))
})

test('native two-pixel emissive line stays exact through motion, extinguishing, occlusion and a cut', () => {
  let history: History | undefined
  for (let k = 0; k < 32; k++) {
    const f = line(),
      x = k + 3
    if (k === 14 || k === 15) {
      f.depth.fill(2, x, x + 2)
      f.instance.fill(1, x, x + 2)
    } else if (k < 8 || k >= 12) f.emission.fill(1, x * 3, (x + 2) * 3)
    if (k === 24) history = undefined
    const result = restore(f, { history, frames: 8, iterations: 3, nativeResolve: true })
    history = result.history!
    assert.deepEqual(result.radiance, f.emission)
    if (k === 24) assert(history.length.every((h) => h === 1))
    if ([8, 12, 14, 16].includes(k)) assert.equal(history.length[x], 1)
  }
})

test('fragment backend uses disjoint MRTs and a reusable full-resolution lease without host pixel transfers', async () => {
  const textures = new Set<object>(),
    uniforms: number[][] = [],
    activeOutputs: object[][] = []
  const frames = new Map<object, object[]>()
  let frame: object | null = null
  let checks = 0,
    draws = 0
  const create = () => ({})
  const context = {
    canvas: { addEventListener: noOp },
    TEXTURE0: 100,
    COLOR_ATTACHMENT0: 200,
    FRAMEBUFFER_COMPLETE: 300,
    isContextLost: () => false,
    getExtension: (name: string) => (name === 'EXT_color_buffer_float' ? {} : null),
    getParameter: () => 8192,
    createTexture: () => {
      const t = create()
      textures.add(t)
      return t
    },
    deleteTexture: (t: object) => assert(textures.delete(t)),
    createBuffer: create,
    createFramebuffer: () => {
      const t = create()
      frames.set(t, [])
      return t
    },
    deleteFramebuffer: (fb: object) => assert(frames.delete(fb)),
    bindFramebuffer: (_target: number, fb: object | null) => {
      frame = fb
    },
    framebufferTexture2D: (_target: number, point: number, _type: number, t: object) => {
      frames.get(frame!)![point - 200] = t
    },
    checkFramebufferStatus: () => {
      checks++
      return 300
    },
    texStorage2D: (_target: number, _n: number, _format: number, w: number, h: number) => {
      assert.deepEqual([w, h], [plan.width, plan.height])
    },
    createProgram: create,
    createShader: create,
    getProgramParameter: () => true,
    getUniformLocation: create,
    getUniformBlockIndex: () => 0,
    uniform4fv: (_loc: object, config: Float32Array) => uniforms.push([...config]),
    drawArrays: () => {
      const outputs = frames.get(frame!)!
      assert.equal(new Set(outputs).size, outputs.length)
      activeOutputs.push(outputs)
      draws++
    },
    shaderSource: noOp,
    compileShader: noOp,
    attachShader: noOp,
    linkProgram: noOp,
    deleteShader: noOp,
    useProgram: noOp,
    uniform1i: noOp,
    uniformBlockBinding: noOp,
    viewport: noOp,
    colorMask: noOp,
    disable: noOp,
    bindVertexArray: noOp,
    drawBuffers: noOp,
    bindTexture: noOp,
    texParameteri: noOp,
    activeTexture: noOp,
    bindSampler: noOp,
    bindBuffer: noOp,
    bindBufferBase: noOp,
    bufferData: noOp,
    deleteBuffer: noOp,
  } as unknown as WebGL2RenderingContext
  const guides = Array.from({ length: 4 }, create),
    light = Array.from({ length: 4 }, create)
  const input = { ...plan, guides, light, stationary: true }
  const a = await encodeDenoiseGL(context, input)
  assert.deepEqual(
    activeOutputs.map((set) => set.length),
    [4, 4, 2, 2, 2, 3],
  )
  assert.equal(uniforms[0][3], 0)
  const b = await encodeDenoiseGL(context, { ...input, history: a.history })
  assert.equal(uniforms[3][3], 1)
  const inspections = checks
  a.dispose()
  const c = await encodeDenoiseGL(context, { ...input, history: b.history, cut: true })
  assert.equal(uniforms[6][3], 0)
  assert.equal(draws, 18)
  assert.equal(c.display, a.display)
  assert.notEqual(c.display, b.display)
  assert.equal(c.bytes, b.bytes)
  assert.equal(inspections, checks)
  assert(!activeOutputs.flat().some((t) => [...guides, ...light].includes(t)))
  b.dispose()
  c.dispose()
  assert.equal(frames.size + textures.size, 0)
})
