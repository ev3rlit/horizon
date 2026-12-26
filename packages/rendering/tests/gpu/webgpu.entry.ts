import type { Format } from '../../src/ir/types'
import type { Binding, Layout } from '../../src/shader/types'
import type {
  Bound,
  DevicePipeline,
  DeviceTexture,
  PipelineDescription,
  RasterWork,
  TextureDescription,
} from '../../src/device/types'
import { createWebGPUDevice, createWebGPUDeviceResult, DeviceFault } from '../../src/device/webgpu'
import type { WebGPUDevice, WebGPUDeviceOptions } from '../../src/device/webgpu'
import { fullscreen, uniforms, wgslProgram } from '../wgsl-program'

type Batch = RasterWork['batches'][number]

const texture = (change: Partial<TextureDescription> = {}): TextureDescription => ({
  label: 'target',
  format: 'rgba16float',
  shape: '2d',
  width: 8,
  height: 8,
  depth: 1,
  mips: 1,
  store: false,
  render: true,
  ...change,
})
const block = (name: string, type: 'f32' | 'u32' | 'vec4f', size: number): Layout => ({
  size: 16,
  fields: [{ name, type, offset: 0, size }],
})
const floats = (...values: number[]): Bound => ({
  kind: 'uniform',
  bytes: new Uint8Array(new Float32Array(values).buffer),
})
const words = (...values: number[]): Bound => ({
  kind: 'uniform',
  bytes: new Uint8Array(new Uint32Array(values).buffer),
})
const sampled = (
  name: string,
  shape: TextureDescription['shape'] = '2d',
  sample: Extract<Binding, { kind: 'texture' }>['sample'] = 'float',
): Binding => ({ kind: 'texture', name, read: 0, copy: 'current', shape, sample })
const state = { cull: 'none', topology: 'triangles', vertices: [] } as const
const triangle = { kind: 'vertices', count: 3, instances: 1 } as const
const draw = (pipeline: DevicePipeline, bindings: readonly (Bound | null)[] = []): Batch => ({
  pipeline,
  bindings,
  vertices: [],
  draw: triangle,
})
function onto(
  target: DeviceTexture,
  batches: readonly Batch[],
  change: Partial<RasterWork> = {},
): RasterWork {
  const { width, height, label } = target.description
  return {
    label: `draw ${label}`,
    colors: [{ texture: target, mip: 0, layer: 0, load: 'clear' }],
    viewport: { x: 0, y: 0, width, height },
    batches,
    ...change,
  }
}
/** Fills the target with a colour that comes from a uniform. */
const flat = (label = 'flat', change: Partial<PipelineDescription> = {}): PipelineDescription => ({
  program: wgslProgram(
    label,
    ['vertex', 'fragment'],
    [uniforms(block('color', 'vec4f', 16))],
    `struct U { color: vec4f }
@group(0) @binding(0) var<uniform> u: U;
@fragment fn fragment() -> @location(0) vec4f { return u.color; }${fullscreen}`,
  ),
  targets: [{ format: 'rgba16float' }],
  raster: state,
  ...change,
})
let features: 'all' | 'core' = 'all'
/** Runs a scene, waits for it and closes the device. Any GPU error rejects through `idle`. */
async function run<T>(
  work: (device: WebGPUDevice) => Promise<T>,
  options: WebGPUDeviceOptions = {},
): Promise<T> {
  const device = await createWebGPUDevice({ debug: true, features, ...options })
  try {
    const result = await work(device)
    await device.idle()
    return result
  } finally {
    device.dispose()
  }
}
/** Reads after a frame of its own. */
async function pixels(device: WebGPUDevice, target: DeviceTexture, mip = 0, layer = 0) {
  const encoder = device.begin(1000)
  const read = encoder.read({ texture: target, mip, layer })
  encoder.submit()
  return [...(await read).data]
}
const code = (error: unknown) =>
  error instanceof DeviceFault
    ? {
        code: error.data.code,
        path: error.data.path,
        message: error.message,
        context: error.data.context,
      }
    : { code: String(error), path: [], message: '', context: {} }
const caught = async (work: () => unknown) => {
  try {
    await work()
  } catch (error) {
    return code(error)
  }
  return { code: 'nothing', path: [], message: '', context: {} }
}

const tests = {
  /** Selects what the devices of the following calls ask for. */
  use(next: 'all' | 'core') {
    features = next
  },

  /** Asks the API itself what each format can do and compares it with the report. */
  async capabilities() {
    const device = await createWebGPUDevice({ features })
    const { gpu, capabilities } = device
    const probe = async (make: () => unknown) => {
      gpu.pushErrorScope('validation')
      try {
        make()
      } catch {
        await gpu.popErrorScope()
        return false
      }
      return !(await gpu.popErrorScope())
    }
    const wrong: string[] = []
    for (const [format, claimed] of Object.entries(capabilities.formats) as [
      Format,
      Record<string, boolean>,
    ][]) {
      const depth = format.startsWith('depth')
      const integer = format.endsWith('uint')
      const value = integer ? 'vec4u' : 'vec4f'
      const target = (blend: boolean) => () => {
        const module = gpu.createShaderModule({
          code: `@vertex fn v() -> @builtin(position) vec4f { return vec4f(0); }
@fragment fn f() -> @location(0) ${value} { return ${value}(0); }`,
        })
        const one = { srcFactor: 'one', dstFactor: 'one' } as const
        gpu.createRenderPipeline({
          layout: 'auto',
          vertex: { module },
          ...(depth
            ? { depthStencil: { format, depthWriteEnabled: true, depthCompare: 'greater' } }
            : {
                fragment: {
                  module,
                  targets: [{ format, ...(blend && { blend: { color: one, alpha: one } }) }],
                },
              }),
        })
      }
      const actual: Record<string, boolean> = {
        render: await probe(target(false)),
        blend: !depth && (await probe(target(true))),
        store: await probe(() =>
          gpu.createBindGroupLayout({
            entries: [{ binding: 0, visibility: 4, storageTexture: { format, access: 'write-only' } }],
          }),
        ),
        filter:
          !depth &&
          (await probe(() => {
            const layout = gpu.createBindGroupLayout({
              entries: [{ binding: 0, visibility: 2, texture: {} }],
            })
            const view = gpu.createTexture({ format, size: [1, 1], usage: 4 }).createView()
            gpu.createBindGroup({ layout, entries: [{ binding: 0, resource: view }] })
          })),
      }
      for (const name of ['render', 'blend', 'store', 'filter'])
        if (actual[name] !== claimed[name]) wrong.push(`${format}.${name}: claims ${claimed[name]}`)
    }
    const { supports, limits } = capabilities
    device.dispose()
    return { wrong, supports, limits }
  },

  /** Writes a volume and an array from compute and samples the volume with a filter. */
  compute: () =>
    run(async (device) => {
      const kernel = (shape: '3d' | '2d-array') =>
        device.createPipeline({
          program: wgslProgram(
            `fill ${shape}`,
            ['compute'],
            [{ kind: 'storageTexture', name: 'out', write: 0, format: 'rgba16float', shape }],
            `@group(0) @binding(0) var out: texture_storage_${shape.replace('-', '_')}<rgba16float, write>;
@compute @workgroup_size(4, 4, 1) fn compute(@builtin(global_invocation_id) id: vec3u) {
  textureStore(out, id${shape === '3d' ? '' : '.xy, id.z'}, vec4f(vec3f(id), 1.0));
}`,
          ),
          targets: [],
        })
      const size = { width: 4, height: 4, depth: 3, store: true, render: false } as const
      const volume = device.createTexture(texture({ ...size, label: 'volume', shape: '3d' }))
      const layers = device.createTexture(texture({ ...size, label: 'layers', shape: '2d-array' }))
      const target = device.createTexture(texture({ width: 2, height: 1 }))
      const show = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'show',
          ['vertex', 'fragment'],
          [sampled('volume', '3d'), { kind: 'sampler', name: 'linear', sampler: {} }],
          `@group(0) @binding(0) var volume: texture_3d<f32>;
@group(0) @binding(1) var linear: sampler;
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  // Halfway between texels 1 and 2 of every axis, then at the centre of texel 0.
  let uv = select(vec3f(0.125, 0.125, 0.5 / 3.0), vec3f(0.5, 0.5, 2.0 / 3.0), at.x < 1.0);
  return textureSampleLevel(volume, linear, uv, 0.0);
}${fullscreen}`,
        ),
      })
      const encoder = device.begin(1)
      for (const [shape, output] of [
        ['3d', volume],
        ['2d-array', layers],
      ] as const)
        encoder.compute({
          label: shape,
          pipeline: await kernel(shape),
          bindings: [{ kind: 'storageTexture', target: { texture: output, mip: 0, layer: 0 } }],
          workgroups: [1, 1, 3],
        })
      encoder.raster(
        onto(target, [
          draw(show, [
            { kind: 'texture', texture: volume },
            { kind: 'sampler', sampler: {} },
          ]),
        ]),
      )
      const slice = encoder.read({ texture: volume, mip: 0, layer: 2 })
      const layer = encoder.read(
        { texture: layers, mip: 0, layer: 1 },
        { x: 1, y: 2, width: 2, height: 1 },
      )
      const shown = encoder.read({ texture: target, mip: 0, layer: 0 })
      encoder.submit()
      return {
        slice: [...(await slice).data].slice(-4),
        layer: [...(await layer).data],
        shown: [...(await shown).data],
      }
    }),

  /** Compute writes the arguments and the instance list that a draw then uses. */
  indirectCompute: () =>
    run(async (device) => {
      const args = device.createBuffer({
        label: 'args',
        bytes: 32,
        words: 1,
        usage: ['storage', 'indirect'],
      })
      const pipeline = await device.createPipeline({
        program: wgslProgram(
          'arguments',
          ['compute'],
          [{ kind: 'storageBuffer', name: 'args', write: 0 }],
          `@group(0) @binding(0) var<storage, read_write> args: array<u32>;
@compute @workgroup_size(1) fn compute(@builtin(global_invocation_id) id: vec3u) {
  // Runs once from the CPU and then as often as it asked for itself.
  if (args[0] == 0u) { args[0] = 1u; args[1] = 1u; args[2] = 1u; args[4] = 3u; args[5] = 1u; }
}`,
        ),
        targets: [],
      })
      const counter = await device.createPipeline({
        program: wgslProgram(
          'count',
          ['compute'],
          [{ kind: 'storageBuffer', name: 'total', write: 0 }],
          `@group(0) @binding(0) var<storage, read_write> total: atomic<u32>;
@compute @workgroup_size(1) fn compute() { atomicAdd(&total, 5u); }`,
        ),
        targets: [],
      })
      const total = device.createBuffer({ label: 'total', bytes: 4, words: 1, usage: ['storage'] })
      const target = device.createTexture(texture({ width: 2, height: 2 }))
      const fill = await device.createPipeline(flat())
      const encoder = device.begin(1)
      encoder.compute({
        label: 'arguments',
        pipeline,
        bindings: [{ kind: 'buffer', buffer: args }],
        workgroups: [1, 1, 1],
      })
      encoder.compute({
        label: 'count',
        pipeline: counter,
        bindings: [{ kind: 'buffer', buffer: total }],
        workgroups: { buffer: args, offset: 0 },
      })
      encoder.raster(
        onto(target, [
          {
            ...draw(fill, [floats(1, 2, 3, 4)]),
            draw: { kind: 'indirect', args, first: 1, count: 1, indexed: false },
          },
        ]),
      )
      const [sum, color] = [encoder.read(total), encoder.read({ texture: target, mip: 0, layer: 0 })]
      encoder.submit()
      return { sum: [...(await sum).data], color: [...(await color).data].slice(0, 4) }
    }),

  /** Vertex and instance buffers, indices, reversed depth and every blend mode. */
  drawing: () =>
    run(async (device) => {
      const vertices = [
        { stride: 8, step: 'vertex', attributes: [{ location: 0, offset: 0, type: 'vec2f' }] },
        {
          stride: 32,
          step: 'instance',
          attributes: [
            { location: 1, offset: 0, type: 'vec4f' },
            { location: 2, offset: 16, type: 'vec3f' },
          ],
        },
      ] as const
      const program = wgslProgram(
        'quads',
        ['vertex', 'fragment'],
        [],
        `struct Quad { @builtin(position) position: vec4f, @location(0) color: vec3f }
@vertex fn vertex(@location(0) corner: vec2f, @location(1) place: vec4f, @location(2) color: vec3f) -> Quad {
  return Quad(vec4f(corner * place.w + place.xy, place.z, 1.0), color);
}
@fragment fn fragment(quad: Quad) -> @location(0) vec4f { return vec4f(quad.color, 1.0); }`,
      )
      const pipeline = await device.createPipeline({
        program,
        targets: [{ format: 'rgba16float' }],
        raster: { ...state, vertices, cull: 'back', depth: { format: 'depth32float' } },
      })
      const buffer = (label: string, usage: 'vertex' | 'index', data: Float32Array | Uint32Array) => {
        const made = device.createBuffer({ label, bytes: data.byteLength, words: 1, usage: [usage] })
        device.writeBuffer(made, 0, data)
        return made
      }
      const corners = buffer('corners', 'vertex', new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]))
      // Three unused indices in front check that `first` is respected.
      const indices = buffer('indices', 'index', new Uint32Array([0, 0, 0, 0, 1, 2, 0, 2, 3]))
      const instances = buffer(
        'instances',
        'vertex',
        // The near quad covers the upper left quarter and is drawn first.
        new Float32Array([-0.5, 0.5, 0.75, 0.5, 1, 0, 0, 0, 0, 0, 0.25, 1, 0, 1, 0, 0]),
      )
      const target = device.createTexture(texture({ width: 2, height: 2 }))
      const depth = device.createTexture(
        texture({ label: 'depth', format: 'depth32float', width: 2, height: 2 }),
      )
      const encoder = device.begin(1)
      encoder.raster(
        onto(
          target,
          [
            {
              pipeline,
              bindings: [],
              vertices: [corners, instances],
              indices,
              draw: { kind: 'indexed', first: 3, count: 6, instances: 2 },
            },
          ],
          { depth: { texture: depth, mip: 0, layer: 0, load: 'clear', clear: 0, write: true } },
        ),
      )
      const color = encoder.read({ texture: target, mip: 0, layer: 0 })
      const far = encoder.read({ texture: depth, mip: 0, layer: 0 })
      const part = encoder.read(
        { texture: depth, mip: 0, layer: 0 },
        { x: 1, y: 1, width: 1, height: 1 },
      )
      encoder.submit()

      const blends: Record<string, number[]> = {}
      for (const blend of ['add', 'over', 'premultiplied', 'multiply', 'min', 'max'] as const) {
        const blended = await device.createPipeline(
          flat(blend, { targets: [{ format: 'rgba16float', blend }] }),
        )
        const next = device.begin(2)
        next.raster(
          onto(target, [draw(blended, [floats(0.5, 2, 0, 0.5)])], {
            colors: [{ texture: target, mip: 0, layer: 0, load: 'clear', clear: [1, 1, 1, 0.25] }],
          }),
        )
        next.submit()
        blends[blend] = (await pixels(device, target)).slice(0, 4)
      }
      return {
        color: [...(await color).data],
        depth: [...(await far).data],
        part: await part.then((read) => ({ ...read, data: [...read.data] })),
        blends,
      }
    }),

  /** 600 records, more than one block of draw indices, each colouring its own pixel. */
  indirect: () =>
    run(async (device) => {
      const [width, height] = [32, 20]
      const pipeline = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'records',
          ['vertex', 'fragment'],
          [{ kind: 'draw' }],
          `struct Draw { index: u32 }
@group(0) @binding(0) var<uniform> draw: Draw;
@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u)) + vec2f(f32(draw.index % 32u), f32(draw.index / 32u));
  return vec4f(corner.x / 16.0 - 1.0, 1.0 - corner.y / 10.0, 0.0, 1.0);
}
@fragment fn fragment() -> @location(0) vec4f { return vec4f(f32(draw.index)); }`,
        ),
      })
      const count = 600
      const records = new Uint32Array((count + 5) * 5)
      for (let i = 0; i < count + 5; i++) records.set([6, 1, 0, 0, 0], i * 5)
      const args = device.createBuffer({
        label: 'args',
        bytes: records.byteLength,
        words: 5,
        usage: ['indirect'],
      })
      device.writeBuffer(args, 0, records)
      const indices = device.createBuffer({ label: 'indices', bytes: 24, words: 1, usage: ['index'] })
      device.writeBuffer(indices, 0, new Uint32Array([0, 1, 2, 2, 1, 3]))
      const target = device.createTexture(texture({ width, height }))
      for (let frame = 0; frame < 3; frame++) {
        const encoder = device.begin(frame)
        encoder.raster(
          onto(target, [
            {
              pipeline,
              bindings: [null],
              vertices: [],
              indices,
              draw: { kind: 'indirect', args, first: 5, count, indexed: true },
            },
          ]),
        )
        encoder.submit()
      }
      const data = await pixels(device, target)
      const wrong = Array.from({ length: width * height }, (_, i) => i).filter(
        (i) => data[i * 4] !== (i >= 5 && i < count + 5 ? i : 0),
      )
      return { wrong, groups: device.statistics.bindGroups }
    }),

  /** Uniform bytes beyond one page, and writes between two passes of one frame. */
  ordering: () =>
    run(async (device) => {
      const count = 1500
      const [width, height] = [50, 30]
      const pixel = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'pixel',
          ['vertex', 'fragment'],
          [uniforms(block('index', 'u32', 4))],
          `struct U { index: u32 }
@group(0) @binding(0) var<uniform> u: U;
@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u)) * 2.0 + vec2f(f32(u.index % 50u), f32(u.index / 50u));
  return vec4f(corner.x / 25.0 - 1.0, 1.0 - corner.y / 15.0, 0.0, 1.0);
}
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  if (u32(at.x) + u32(at.y) * 50u != u.index) { discard; }
  return vec4f(f32(u.index));
}`,
        ),
      })
      const many = device.createTexture(texture({ width, height }))
      const encoder = device.begin(1)
      encoder.raster(
        onto(
          many,
          Array.from({ length: count }, (_, i) => draw(pixel, [words(i, 0, 0, 0)])),
        ),
      )
      encoder.submit()
      const data = await pixels(device, many)

      const fromBuffer = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'from buffer',
          ['vertex', 'fragment'],
          [{ kind: 'buffer', name: 'values', read: 0, words: 1 }],
          `@group(0) @binding(0) var<storage, read> values: array<f32>;
@fragment fn fragment() -> @location(0) vec4f { return vec4f(values[1]); }${fullscreen}`,
        ),
      })
      const values = device.createBuffer({ label: 'values', bytes: 8, words: 1, usage: ['storage'] })
      const targets = [1, 2, 3].map((i) =>
        device.createTexture(texture({ label: `t${i}`, width: 1, height: 1 })),
      )
      const before = device.statistics.submissions
      const split = device.begin(2)
      device.writeBuffer(values, 4, new Float32Array([10]))
      split.raster(onto(targets[0], [draw(fromBuffer, [{ kind: 'buffer', buffer: values }])]))
      device.writeBuffer(values, 4, new Float32Array([20]))
      split.raster(onto(targets[1], [draw(fromBuffer, [{ kind: 'buffer', buffer: values }])]))
      split.raster(onto(targets[2], [draw(fromBuffer, [{ kind: 'buffer', buffer: values }])]))
      const target = { texture: targets[2], mip: 0, layer: 0 }
      const early = split.read(target)
      device.writeTexture(
        target,
        { x: 0, y: 0, width: 1, height: 1 },
        new Uint16Array([0x3c00, 0, 0, 0]),
      )
      const late = split.read(target)
      // Releasing after use must not disturb the commands that are still waiting.
      device.release(targets[2])
      split.submit()
      const submissions = device.statistics.submissions - before
      await device.idle()
      return {
        wrong: Array.from({ length: count }, (_, i) => i).filter((i) => data[i * 4] !== i),
        seen: [(await pixels(device, targets[0]))[0], (await pixels(device, targets[1]))[0]],
        texture: [(await early).data[0], (await late).data[0]],
        submissions,
        timing: device.timing()?.passes.map((pass) => pass.label),
      }
    }),

  /** Views of single mips, faces and slices, and copies between them. */
  subresources: () =>
    run(async (device) => {
      const half = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'half',
          ['vertex', 'fragment'],
          [sampled('source')],
          `@group(0) @binding(0) var source: texture_2d<f32>;
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2u(at.xy) * 2u;
  return max(max(textureLoad(source, p, 0), textureLoad(source, p + vec2u(1, 0), 0)),
    max(textureLoad(source, p + vec2u(0, 1), 0), textureLoad(source, p + vec2u(1, 1), 0)));
}${fullscreen}`,
        ),
      })
      const chain = device.createTexture(texture({ label: 'chain', mips: 4 }))
      const texels = new Uint16Array(8 * 8 * 4)
      texels[(5 * 8 + 6) * 4] = 0x4200 // 3.0 at x 6, y 5
      device.writeTexture(
        { texture: chain, mip: 0, layer: 0 },
        { x: 0, y: 0, width: 8, height: 8 },
        texels,
      )
      const encoder = device.begin(1)
      for (let mip = 1; mip < 4; mip++)
        encoder.raster({
          label: `mip ${mip}`,
          colors: [{ texture: chain, mip, layer: 0, load: 'discard' }],
          viewport: { x: 0, y: 0, width: 8 >> mip, height: 8 >> mip },
          batches: [draw(half, [{ kind: 'texture', texture: chain, mip: mip - 1 }])],
        })
      const second = encoder.read({ texture: chain, mip: 1, layer: 0 })
      const last = encoder.read({ texture: chain, mip: 3, layer: 0 })

      const fill = await device.createPipeline(flat())
      const cube = device.createTexture(
        texture({ label: 'cube', shape: 'cube', depth: 6, width: 4, height: 4 }),
      )
      const volume = device.createTexture(
        texture({ label: 'volume', shape: '3d', depth: 4, width: 4, height: 4 }),
      )
      for (const target of [cube, volume])
        for (let layer = 0; layer < target.description.depth; layer++)
          encoder.raster(
            onto(target, [draw(fill, [floats(layer + 1, 0, 0, 1)])], {
              colors: [{ texture: target, mip: 0, layer, load: 'clear' }],
            }),
          )
      const direction = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'direction',
          ['vertex', 'fragment'],
          [sampled('cube', 'cube'), { kind: 'sampler', name: 'point', sampler: { filter: 'nearest' } }],
          `@group(0) @binding(0) var cube: texture_cube<f32>;
@group(0) @binding(1) var point: sampler;
@fragment fn fragment() -> @location(0) vec4f {
  return vec4f(textureSampleLevel(cube, point, vec3f(-1, 0, 0), 0.0).r, textureSampleLevel(cube, point, vec3f(0, 0, 1), 0.0).r, 0, 1);
}${fullscreen}`,
        ),
      })
      const shown = device.createTexture(texture({ width: 1, height: 1 }))
      encoder.raster(
        onto(shown, [
          draw(direction, [
            { kind: 'texture', texture: cube },
            { kind: 'sampler', sampler: { filter: 'nearest' } },
          ]),
        ]),
      )
      const array = device.createTexture(
        texture({ label: 'array', shape: '2d-array', depth: 6, width: 4, height: 4 }),
      )
      encoder.copyTexture(
        { texture: cube, mip: 0, layer: 2 },
        { texture: array, mip: 0, layer: 1 },
        4,
        4,
        3,
      )
      encoder.submit()
      return {
        second: [...(await second).data],
        last: [...(await last).data],
        faces: (await pixels(device, shown)).slice(0, 2),
        slice: (await pixels(device, volume, 0, 2))[0],
        copied: await Promise.all(
          [0, 1, 3, 4].map(async (layer) => (await pixels(device, array, 0, layer))[0]),
        ),
      }
    }),

  /** Reads every format back after clearing it to known values. */
  readback: () =>
    run(async (device) => {
      const formats: Record<string, number[]> = {}
      const names = Object.entries(device.capabilities.formats)
      for (const [name] of names) {
        const format = name as Format
        const target = device.createTexture(texture({ label: format, format, width: 3, height: 2 }))
        const depth = format.startsWith('depth')
        const at = { texture: target, mip: 0, layer: 0 }
        const encoder = device.begin(1)
        encoder.raster({
          label: format,
          colors: depth
            ? []
            : [
                {
                  ...at,
                  load: 'clear',
                  clear: format.endsWith('uint') ? [1, 2, 3, 200] : [0.25, 0.5, 1, 0.75],
                },
              ],
          ...(depth && { depth: { ...at, load: 'clear', clear: 0.25, write: true } }),
          viewport: { x: 0, y: 0, width: 3, height: 2 },
          batches: [],
        })
        const read = encoder.read(at, { x: 1, y: 1, width: 2, height: 1 })
        encoder.submit()
        const { width, height, channels, data } = await read
        formats[format] = [width, height, channels, ...[...data].slice(-channels)]
      }
      return { formats, idle: device.statistics.idleReadbacks }
    }),

  /** Repeats a frame with changing resources and watches the caches. */
  caches: () =>
    run(async (device) => {
      const pipeline = await device.createPipeline(flat())
      const copy = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'copy',
          ['vertex', 'fragment'],
          [sampled('source')],
          `@group(0) @binding(0) var source: texture_2d<f32>;
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  return textureLoad(source, vec2u(at.xy), 0);
}${fullscreen}`,
        ),
      })
      const history = ['a', 'b'].map((label) => device.createTexture(texture({ label })))
      const steady: number[] = []
      for (let frame = 0; frame < 20; frame++) {
        const encoder = device.begin(frame)
        encoder.raster(onto(history[frame % 2], [draw(pipeline, [floats(frame, 0, 0, 1)])]))
        const temporary = device.createTexture(texture({ label: 'temporary' }))
        encoder.raster(onto(temporary, [draw(copy, [{ kind: 'texture', texture: history[frame % 2] }])]))
        const output = device.createTexture(texture({ label: 'output' }))
        encoder.raster(onto(output, [draw(copy, [{ kind: 'texture', texture: temporary }])]))
        device.release(temporary)
        device.release(output)
        encoder.submit()
        steady.push(device.statistics.bindGroups)
      }
      const used = device.statistics
      history.forEach(device.release)
      const released = await caught(() => device.begin(99).raster(onto(history[0], [])))
      return { steady, used, after: device.statistics.bindGroups, released: released.code }
    }),

  /** Keeps earlier parts when a pass over part of a target does not care about old texels. */
  parts: () =>
    run(async (device) => {
      const pipeline = await device.createPipeline(flat())
      const target = device.createTexture(texture({ width: 2, height: 1 }))
      for (let part = 0; part < 2; part++) {
        const encoder = device.begin(part)
        encoder.raster(
          onto(target, [draw(pipeline, [floats(part + 1, 0, 0, 1)])], {
            colors: [{ texture: target, mip: 0, layer: 0, load: 'discard' }],
            scissor: { x: part, y: 0, width: 1, height: 1 },
          }),
        )
        encoder.submit()
      }
      // Depth that is only tested can be sampled by the same pass.
      const depth = device.createTexture(texture({ label: 'depth', format: 'depth32float' }))
      const both = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'both',
          ['vertex', 'fragment'],
          [
            sampled('depth', '2d', 'compare'),
            { kind: 'sampler', name: 'compare', sampler: { compare: 'greater' } },
          ],
          `@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var compare: sampler_comparison;
@fragment fn fragment() -> @location(0) vec4f {
  return vec4f(textureSampleCompareLevel(depth, compare, vec2f(0.5), 0.6),
    textureSampleCompareLevel(depth, compare, vec2f(0.5), 0.4), 0, 1);
}${fullscreen.replace('0.0, 1.0)', '0.5, 1.0)')}`,
        ),
        raster: { ...state, depth: { format: 'depth32float', write: false, compare: 'equal' } },
      })
      const shown = device.createTexture(texture())
      const encoder = device.begin(3)
      const at = { texture: depth, mip: 0, layer: 0 }
      encoder.raster({
        label: 'clear',
        colors: [],
        depth: { ...at, load: 'clear', clear: 0.5, write: true },
        viewport: { x: 0, y: 0, width: 8, height: 8 },
        batches: [],
      })
      encoder.raster(
        onto(
          shown,
          [
            draw(both, [
              { kind: 'texture', texture: depth },
              { kind: 'sampler', sampler: { compare: 'greater' } },
            ]),
          ],
          { depth: { ...at, load: 'load', clear: 0, write: false } },
        ),
      )
      encoder.submit()
      const data = await pixels(device, target)
      return { parts: [data[0], data[4]], compared: (await pixels(device, shown)).slice(0, 4) }
    }),

  /** Mistakes in shaders, layouts and resources, and what becomes of them. */
  async faults() {
    const device = await createWebGPUDevice({ debug: true })
    const broken = flat('broken')
    const lines = broken.program.wgsl!.source.code.replace('return u.color;', '\nreturn u.colour;')
    const text = lines.split('\n')
    const program = {
      ...broken.program,
      wgsl: {
        ...broken.program.wgsl!,
        source: {
          code: lines,
          lines: text.map((line, i) =>
            line.includes('colour')
              ? { origin: 'material.sand', line: 42 }
              : { origin: 'pass.main', line: i },
          ),
        },
      },
    }
    const compile = await caught(() => device.createPipeline({ ...broken, program }))
    // The shader wants a binding that the program does not list.
    const unlisted = await caught(() =>
      device.createPipeline({ ...flat(), program: { ...flat('unlisted').program, bindings: [] } }),
    )
    const missingEntry = await caught(() =>
      device.createPipeline({
        ...flat(),
        program: { ...flat('entry').program, wgsl: { ...flat().program.wgsl!, entries: {} } },
      }),
    )
    const healthy = await caught(() => device.idle())

    // Too few bytes for the struct: only the GPU process notices, some time later.
    const short = await device.createPipeline({
      ...flat(),
      program: wgslProgram(
        'short',
        ['vertex', 'fragment'],
        [{ kind: 'view' }],
        `struct View { a: mat4x4f }
@group(0) @binding(0) var<uniform> view: View;
@fragment fn fragment() -> @location(0) vec4f { return view.a[3]; }${fullscreen}`,
      ),
    })
    const target = device.createTexture(texture())
    const encoder = device.begin(1)
    encoder.raster(onto(target, [draw(short, [floats(1, 2, 3, 4)])]))
    encoder.submit()
    const late = await caught(() => device.idle())
    const cleared = await caught(() => device.idle())

    const quiet = await createWebGPUDevice()
    const huge = quiet.capabilities.limits.textureSize
    const same = await caught(() => quiet.createTexture(texture({ width: huge + 1 })))
    quiet.gpu.createBuffer({ size: 4, usage: 0x1 | 0x80 })
    const uncaught = await caught(() => quiet.idle())
    device.dispose()
    quiet.dispose()
    return { compile, unlisted, missingEntry, healthy, late, cleared, same, uncaught }
  },

  /** Loses a device while a read is pending, and disposes another. */
  async loss() {
    const device = await createWebGPUDevice()
    const target = device.createTexture(texture())
    const encoder = device.begin(1)
    const read = encoder.read({ texture: target, mip: 0, layer: 0 })
    encoder.submit()
    device.gpu.destroy()
    const pending = await caught(() => read)
    const reason = await device.lost
    const begin = await caught(() => device.begin(2))
    await device.idle()
    device.dispose()

    const other = await createWebGPUDevice()
    const unsubmitted = other
      .begin(1)
      .read({ texture: other.createTexture(texture()), mip: 0, layer: 0 })
    other.dispose()
    other.dispose()
    const result = await createWebGPUDeviceResult({ features: 'core' })
    if (result.ok) result.value.dispose()
    return {
      pending: pending.code,
      reason,
      begin: begin.code,
      dropped: (await caught(() => unsubmitted)).code,
      disposed: await other.lost,
      closed: (await caught(() => other.createTexture(texture()))).code,
      again: result.ok,
    }
  },

  /** Shows four coloured quarters at the size of the canvas, then a smaller texture. */
  async present() {
    const canvas = document.querySelector('canvas')!
    canvas.style.cssText = 'position:fixed;left:0;top:0'
    const device = await createWebGPUDevice({ canvas, debug: true })
    device.resize(64, 32)
    const corners = await device.createPipeline({
      ...flat(),
      program: wgslProgram(
        'corners',
        ['vertex', 'fragment'],
        [uniforms(block('size', 'vec4f', 16))],
        `struct U { size: vec4f }
@group(0) @binding(0) var<uniform> u: U;
@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let half = step(u.size.xy * 0.5, at.xy);
  return vec4f(0.5 * half.x, half.y, 0.2, 0.0);
}${fullscreen}`,
      ),
      targets: [{ format: 'rgba8unorm' }],
    })
    const show = (width: number, height: number) => {
      const target = device.createTexture(texture({ format: 'rgba8unorm', width, height }))
      const encoder = device.begin(1)
      encoder.raster(onto(target, [draw(corners, [floats(width, height, 0, 0)])]))
      encoder.present(target)
      encoder.submit()
      // The canvas can only be read in the task that drew it.
      const flatCanvas = new OffscreenCanvas(canvas.width, canvas.height)
      const context = flatCanvas.getContext('2d', { willReadFrequently: true })!
      context.drawImage(canvas, 0, 0)
      const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data]
      return [at(1, 1), at(62, 1), at(1, 30), at(62, 30)]
    }
    const [same, scaled] = [show(64, 32), show(16, 8)]
    await device.idle()
    ;(globalThis as { shown?: WebGPUDevice }).shown = device
    return { same, scaled, timing: device.timing()?.passes.map((pass) => pass.label) }
  },

  /** Times a cheap and an expensive pass. */
  timing: () =>
    run(async (device) => {
      const heavy = await device.createPipeline({
        ...flat(),
        program: wgslProgram(
          'heavy',
          ['vertex', 'fragment'],
          [],
          `@fragment fn fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var a = 0.0;
  for (var i = 0u; i < 512u; i++) { a += sin(at.x * f32(i) + a) * 0.001; }
  return vec4f(a);
}${fullscreen}`,
        ),
        targets: [{ format: 'rgba16float', blend: 'add' }],
      })
      const target = device.createTexture(texture({ width: 1000, height: 600 }))
      const small = device.createTexture(texture({ label: 'small' }))
      const samples: { gpu: number | null; heavy: number | null; wall: number }[] = []
      for (let frame = 0; frame < 8; frame++) {
        const start = performance.now()
        const encoder = device.begin(frame)
        encoder.raster(onto(small, [], { label: 'cheap' }))
        encoder.raster(onto(target, Array(4).fill(draw(heavy)), { label: 'heavy' }))
        encoder.submit()
        await device.idle()
        const timing = device.timing()
        samples.push({
          gpu: timing?.gpu ?? null,
          heavy: timing?.passes[1]?.milliseconds ?? null,
          wall: performance.now() - start,
        })
      }
      const last = device.timing()!
      // Several frames in flight at once, more than there are result buffers.
      for (let frame = 8; frame < 20; frame++) {
        const encoder = device.begin(frame)
        encoder.raster(onto(small, [], { label: 'cheap' }))
        encoder.submit()
      }
      await device.idle()
      return {
        samples,
        last,
        newest: device.timing()?.frame,
        rejected: device.statistics.rejectedTimings,
      }
    }),
}
export type WebGPUTests = typeof tests
Object.assign(globalThis, { tests })
