/** Scenes for `webgl2.test.ts`. They run in the browser and return plain numbers, and the
 * programs are written by hand in the form that `linkProgram` produces. */
import { createWebGL2Device, createWebGL2DeviceResult } from '../../src/device/webgl2'
import type { WebGL2Device, WebGL2Options } from '../../src/device/webgl2'
import type {
  Bound,
  DeviceDraw,
  DevicePipeline,
  DeviceTexture,
  PipelineDescription,
  RasterWork,
  Target,
  TextureDescription,
} from '../../src/device/types'
import type { Blend, Format, Sampler } from '../../src/ir/types'
import { glsl, type Binding, type CombinedSampler, type LinkedProgram } from '../../src/shader/types'

type Raster = NonNullable<PipelineDescription['raster']>
type Batch = RasterWork['batches'][number]

const flat: Raster = { cull: 'none', topology: 'triangles', vertices: [] }
let serial = 0

function program(
  vertex: string,
  fragment: string,
  bindings: readonly Binding[] = [],
  samplers: readonly CombinedSampler[] = [],
): LinkedProgram {
  const source = (code: string) => ({
    code,
    lines: code.split('\n').map((_, i) => ({ origin: 'test.module', line: i + 101 })),
  })
  const head = '#version 300 es\n'
  const precision = 'precision highp float;\nprecision highp int;\n'
  return {
    key: `hand ${serial++}`,
    label: 'hand',
    stages: ['vertex', 'fragment'],
    bindings,
    modules: ['test.module'],
    glsl: {
      vertex: source(`${head}${glsl.depthRemap}
uniform highp uint ${glsl.drawIndex};
vec4 place(vec4 p) {
#if !DEPTH_ZERO_TO_ONE
  p.z = 2.0 * p.z - p.w;
#endif
  return vec4(p.x, -p.y, p.zw);
}
${vertex}`),
      fragment: source(`${head}${precision}${fragment}`),
      samplers,
    },
  }
}
/** Covers everything at depth `z`. */
const cover = (z = 0) => `void main() {
  vec2 q = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = place(vec4(q * 2.0 - 1.0, ${z.toFixed(9)}, 1.0));
}`
const paint = (value: string, type = 'vec4') => `out ${type} color;\nvoid main() { color = ${value}; }`
const block = (fields: string) => `layout(std140) uniform ${glsl.uniformsBlock} { ${fields} } u;\n`
const uniforms = (size: number): Binding => ({
  kind: 'uniforms',
  layout: { size, fields: [] },
  values: {},
})

const texture = (change: Partial<TextureDescription> = {}): TextureDescription => ({
  label: 'target',
  format: 'rgba16float',
  shape: '2d',
  width: 4,
  height: 4,
  depth: 1,
  mips: 1,
  store: false,
  render: true,
  ...change,
})
const at = (item: DeviceTexture, mip = 0, layer = 0): Target => ({ texture: item, mip, layer })
const full = (width: number, height = width) => ({ x: 0, y: 0, width, height })
const three: DeviceDraw = { kind: 'vertices', count: 3, instances: 1 }
const batch = (pipeline: DevicePipeline, change: Partial<Batch> = {}): Batch => ({
  pipeline,
  bindings: [],
  vertices: [],
  draw: three,
  ...change,
})
const clear = (target: Target, value: readonly number[] = [0, 0, 0, 0]) => ({
  ...target,
  load: 'clear' as const,
  clear: value,
})
const keep = (target: Target) => ({ ...target, load: 'load' as const })
const numbers = (data: Float32Array | Uint32Array) => Array.from(data)
const reason = async (run: () => unknown) => {
  try {
    await run()
    return null
  } catch (error) {
    const { data, path } = error as { data?: { code: string; context: never }; path: unknown[] }
    if (!data) throw error
    return { code: data.code, path, context: data.context }
  }
}

/** Every scene runs with error checks on and must leave nothing behind. */
async function scene<T>(work: (device: WebGL2Device) => Promise<T>, options: WebGL2Options = {}) {
  const device = await createWebGL2Device({ debug: true, ...options })
  try {
    return await work(device)
  } finally {
    device.dispose()
  }
}

const scenes = {
  async capabilities() {
    const read = (options: WebGL2Options) => scene(async (device) => device.capabilities, options)
    return {
      full: await read({}),
      weak: await read({
        timing: false,
        without: [
          'EXT_color_buffer_float',
          'EXT_float_blend',
          'OES_texture_float_linear',
          'EXT_clip_control',
          'WEBGL_multi_draw',
        ],
      }),
      bare: await read({ without: ['EXT_color_buffer_float', 'EXT_color_buffer_half_float'] }),
    }
  },

  /** A counter-clockwise triangle in the upper left corner of clip space. */
  orientation: (options: WebGL2Options) =>
    scene(async (device) => {
      const corner = `void main() {
        vec2 q = vec2[3](vec2(-1, 1), vec2(-1, -0.1), vec2(0.1, 1))[gl_VertexID];
        gl_Position = place(vec4(q, 0.5, 1.0));
      }`
      const linked = program(corner, paint('vec4(gl_FragCoord.xy, gl_FrontFacing ? 1.0 : 0.5, 1.0)'))
      const draw = async (cull: Raster['cull'], scissor?: RasterWork['scissor']) => {
        const target = device.createTexture(texture())
        const pipeline = await device.createPipeline({
          program: linked,
          targets: [{ format: 'rgba16float' }],
          raster: { ...flat, cull },
        })
        const encoder = device.begin(0)
        encoder.raster({
          label: 'corner',
          colors: [clear(at(target))],
          viewport: full(4),
          ...(scissor && { scissor }),
          batches: [batch(pipeline)],
        })
        const pixels = encoder.read(at(target))
        encoder.submit()
        return numbers((await pixels).data)
      }
      return {
        none: await draw('none'),
        back: await draw('back'),
        front: await draw('front'),
        cut: await draw('none', { x: 1, y: 0, width: 3, height: 1 }),
      }
    }, options),

  /** Nearer means larger. The blue layer is nearer but drawn first. */
  depth: (options: WebGL2Options) =>
    scene(async (device) => {
      const color = device.createTexture(texture())
      const depth = device.createTexture(texture({ label: 'depth', format: 'depth32float' }))
      const layer = (z: number, value: string, change: Partial<Raster['depth']> = {}) =>
        device.createPipeline({
          program: program(cover(z), paint(value)),
          targets: [{ format: 'rgba16float' }],
          raster: {
            ...flat,
            depth: { format: 'depth32float', write: true, compare: 'greater-equal', ...change },
          },
        })
      const encoder = device.begin(0)
      const near = await layer(0.75, 'vec4(0, 0, 1, 1)')
      const far = await layer(0.25, 'vec4(1, 0, 0, 1)')
      const sloped = await layer(0.5, 'vec4(0, 1, 0, 1)', { bias: { constant: 1 << 20, slope: 0 } })
      encoder.raster({
        label: 'layers',
        colors: [clear(at(color))],
        depth: { ...at(depth), load: 'clear', clear: 0, write: true },
        viewport: full(4),
        batches: [batch(near), batch(far)],
      })
      const [pixels, stored] = [encoder.read(at(color)), encoder.read(at(depth), { ...full(1), x: 2 })]
      encoder.raster({
        label: 'bias',
        colors: [clear(at(color))],
        depth: { ...at(depth), load: 'clear', clear: 0, write: true },
        viewport: full(4),
        batches: [batch(sloped)],
      })
      const biased = encoder.read(at(depth), full(1))
      encoder.submit()
      return {
        color: numbers((await pixels).data).slice(0, 4),
        channels: (await stored).channels,
        depth: numbers((await stored).data),
        biased: numbers((await biased).data),
      }
    }, options),

  /** Renders into mips, layers, slices and faces, and samples one mip while drawing the next. */
  subresources: () =>
    scene(async (device) => {
      const result: Record<string, number[][]> = {}
      const shapes = [
        ['2d', 1, 1],
        ['2d-array', 3, 1],
        ['3d', 4, 1],
        ['cube', 6, 1],
      ] as const
      for (const [shape, depth] of shapes) {
        const item = device.createTexture(texture({ shape, depth, mips: 2, format: 'rgba8unorm' }))
        const targets: Target[] = []
        for (let mip = 0; mip < 2; mip++)
          for (let layer = 0; layer < (shape === '3d' ? depth >> mip : depth); layer++)
            targets.push(at(item, mip, layer))
        const encoder = device.begin(0)
        for (const target of targets)
          encoder.raster({
            label: 'clear',
            colors: [clear(target, [target.mip, target.layer / 5, 1, 1])],
            viewport: full(4 >> target.mip),
            batches: [],
          })
        const reads = targets.map((target) => encoder.read(target, { ...full(1), x: 1, y: 1 }))
        encoder.submit()
        result[shape] = (await Promise.all(reads)).map(({ data }) => numbers(data))
      }
      const chain = device.createTexture(texture({ mips: 3 }))
      const halve = await device.createPipeline({
        program: program(
          cover(),
          'uniform highp sampler2D source;\n' +
            paint('texelFetch(source, ivec2(0), 0) * 0.5 + vec4(textureSize(source, 0), 0, 0)'),
          [
            {
              kind: 'texture',
              name: 'source',
              read: 0,
              copy: 'current',
              shape: '2d',
              sample: 'unfilterable',
            },
          ],
          [{ uniform: 'source', texture: 'source', sampler: null }],
        ),
        targets: [{ format: 'rgba16float' }],
        raster: flat,
      })
      const encoder = device.begin(1)
      encoder.raster({
        label: 'top',
        colors: [clear(at(chain), [0, 0, 8, 8])],
        viewport: full(4),
        batches: [],
      })
      for (const mip of [1, 2])
        encoder.raster({
          label: 'halve',
          colors: [{ ...at(chain, mip), load: 'discard' }],
          viewport: full(4 >> mip),
          batches: [batch(halve, { bindings: [{ kind: 'texture', texture: chain, mip: mip - 1 }] })],
        })
      const last = encoder.read(at(chain, 2))
      encoder.submit()
      return { shapes: result, chain: [numbers((await last).data)] }
    }),

  /** Shows single mips and a whole texture to one draw, for every shape, and then again after
   * the content changed. Also counts the textures that are left when the source is released. */
  mipViews: () =>
    scene(async (device) => {
      const result: Record<string, number[]> = {}
      const kinds = {
        '2d': ['sampler2D', 1, 'textureLod(@, vec2(0.5), 9.0)'],
        '2d-array': ['sampler2DArray', 3, 'textureLod(@, vec3(0.5, 0.5, 2.0), 9.0)'],
        '3d': ['sampler3D', 4, 'textureLod(@, vec3(0.5, 0.5, 0.99), 9.0)'],
        cube: ['samplerCube', 6, 'textureLod(@, vec3(0.0, 0.0, -1.0), 9.0)'],
        depth: ['sampler2D', 1, 'textureLod(@, vec2(0.5), 9.0)'],
      } as const
      const target = device.createTexture(texture())
      const before = device.statistics.textures
      for (const [kind, [type, depth, fetch]] of Object.entries(kinds)) {
        const isDepth = kind === 'depth'
        const shape = isDepth ? '2d' : (kind as Exclude<keyof typeof kinds, 'depth'>)
        const format = isDepth ? 'depth32float' : 'rgba16float'
        const names = ['a', 'b', 'c', 'd']
        const linked = program(
          cover(),
          names.map((name) => `uniform highp ${type} ${name};\n`).join('') +
            paint(`vec4(${names.map((name) => `${fetch.replace('@', name)}.x`).join(', ')})`),
          names.map((name) => ({
            ...{ kind: 'texture', name, read: 0, copy: 'current', shape },
            sample: isDepth ? 'depth' : 'unfilterable',
          })),
          names.map((name) => ({ uniform: name, texture: name, sampler: null })),
        )
        const pipeline = await device.createPipeline({
          program: linked,
          targets: [{ format: 'rgba16float' }],
          raster: { ...flat, ...(isDepth && { depth: { format, write: false, compare: 'always' } }) },
        })
        const item = device.createTexture(texture({ shape, depth, mips: 3, format }))
        const seen: number[] = []
        for (const round of [0, 1]) {
          const encoder = device.begin(round)
          for (let mip = 0; mip < 3; mip++) {
            const value = isDepth ? (mip + 1 + round * 4) / 8 : mip + 1 + round * 10
            const viewport = full(4 >> mip)
            const layers = shape === '3d' ? depth >> mip : depth
            for (let layer = 0; layer < layers; layer++)
              encoder.raster({
                label: 'fill',
                colors: isDepth ? [] : [clear(at(item, mip, layer), [value, 0, 0, 1])],
                ...(isDepth && {
                  depth: { ...at(item, mip), load: 'clear', clear: value, write: true },
                }),
                viewport,
                batches: [],
              })
          }
          const bindings = [1, undefined, 0, 2].map((mip): Bound => ({
            kind: 'texture',
            texture: item,
            ...(mip !== undefined && { mip }),
          }))
          encoder.raster({
            label: 'views',
            colors: [clear(at(target))],
            // The depth target itself is read as well, which takes a copy of its own.
            ...(isDepth && { depth: { ...at(item), load: 'load', clear: 0, write: false } }),
            viewport: full(4),
            batches: [batch(pipeline, { bindings })],
          })
          const pixels = encoder.read(at(target), full(1))
          encoder.submit()
          seen.push(...numbers((await pixels).data))
        }
        result[kind] = seen
        device.release(item)
      }
      return { result, left: device.statistics.textures - before }
    }),

  /** Discards one layer after another in separate frames, each filled with its number. */
  layers: () =>
    scene(async (device) => {
      const result: number[][] = []
      const fill = await device.createPipeline({
        program: program(cover(), paint('vec4(float(uint(gl_FragCoord.x)) + 1.0)')),
        targets: [{ format: 'rgba16float' }],
        raster: flat,
      })
      for (const shape of ['2d-array', '3d'] as const) {
        const item = device.createTexture(texture({ shape, depth: 3 }))
        for (let layer = 0; layer < 3; layer++) {
          const encoder = device.begin(layer)
          encoder.raster({
            label: 'layer',
            colors: [{ ...at(item, 0, layer), load: 'discard' }],
            viewport: full(4),
            batches: [batch(fill)],
          })
          encoder.submit()
        }
        const encoder = device.begin(3)
        const reads = [0, 1, 2].map((layer) => encoder.read(at(item, 0, layer), full(1)))
        encoder.submit()
        result.push((await Promise.all(reads)).map(({ data }) => data[0]!))
      }
      return result
    }),

  /** Compares buffers after unaligned writes and copies with a model on the CPU. */
  buffers: () =>
    scene(async (device) => {
      const words = 2048 * 4 * 2 + 7
      const model = Uint32Array.from({ length: words }, (_, i) => i * 7 + 1)
      const make = (label: string, usage: ('vertex' | 'index' | 'indirect' | 'storage')[]) =>
        device.createBuffer({ label, bytes: words * 4, words: 1, usage })
      const table = make('table', ['storage'])
      device.writeBuffer(table, 0, model)
      const patches = [
        [1, 1],
        [3, 6],
        [2048 * 4 - 2, 5],
        [2048 * 4 + 1, 2048 * 4],
        [words - 3, 3],
      ] as const
      for (const [first, length] of patches) {
        const patch = Uint32Array.from({ length }, (_, i) => 0xf0000000 + first + i)
        // A view with an odd offset: WebGL would refuse it as words.
        const bytes = new Uint8Array(length * 4 + 1)
        bytes.set(new Uint8Array(patch.buffer), 1)
        device.writeBuffer(table, first * 4, bytes.subarray(1))
        model.set(patch, first)
      }
      const linked = program(
        cover(),
        `uniform highp usampler2D words;
         uint word(uint w) {
           int t = int(w >> 2u);
           return texelFetch(words, ivec2(t % ${glsl.bufferRow}, t / ${glsl.bufferRow}), 0)[w & 3u];
         }
         ${paint('uvec4(word(uint(gl_FragCoord.x) + uint(gl_FragCoord.y) * 128u), 0u, 0u, 1u)', 'uvec4')}`,
        [{ kind: 'buffer', name: 'words', read: 0, words: 1 }],
        [{ uniform: 'words', texture: 'words', sampler: null }],
      )
      const pipeline = await device.createPipeline({
        program: linked,
        targets: [{ format: 'r32uint' }],
        raster: flat,
      })
      const target = device.createTexture(texture({ format: 'r32uint', width: 128, height: 129 }))
      const copies = {
        storage: make('storage', ['storage']),
        vertex: make('vertex', ['vertex']),
        both: make('both', ['vertex', 'storage']),
        again: make('again', ['storage']),
      }
      const encoder = device.begin(0)
      encoder.raster({
        label: 'dump',
        colors: [clear(at(target))],
        viewport: { x: 0, y: 0, width: 128, height: 129 },
        batches: [batch(pipeline, { bindings: [{ kind: 'buffer', buffer: table }] })],
      })
      for (const copy of [copies.storage, copies.vertex, copies.both])
        encoder.copyBuffer(table, copy, words * 4)
      encoder.copyBuffer(copies.vertex, copies.again, 28)
      const shown = encoder.read(at(target))
      const direct = encoder.read(table)
      const reads = Object.values(copies).map((copy) => encoder.read(copy))
      encoder.submit()
      const same = (data: ArrayLike<number>, stride = 1, count = words) =>
        model.subarray(0, count).every((word, i) => data[i * stride] === word)
      const [storage, vertex, both, again] = await Promise.all(reads)
      const index = make('index', ['index'])
      const args = make('args', ['indirect'])
      const refused = device.begin(1)
      refused.copyBuffer(table, index, 4)
      const toIndex = await reason(() => refused.submit())
      const second = device.begin(2)
      second.copyBuffer(table, args, 4)
      return {
        shader: same((await shown).data, 4),
        read: same((await direct).data),
        storage: same(storage!.data),
        vertex: same(vertex!.data),
        both: same(both!.data),
        partial: same(again!.data, 1, 7) && again!.data[7] === 0,
        toIndex,
        toArguments: await reason(() => second.submit()),
      }
    }),

  /** One depth texture, compared through one sampler and read raw through another. */
  shadow: () =>
    scene(async (device) => {
      const depth = device.createTexture(texture({ label: 'map', format: 'depth32float' }))
      const target = device.createTexture(texture())
      const fill = await device.createPipeline({
        program: program(cover(0.4), 'void main() { if (gl_FragCoord.x > 2.0) discard; }'),
        targets: [],
        raster: {
          ...flat,
          depth: { format: 'depth32float', write: true, compare: 'always' },
        },
      })
      const map = { kind: 'texture', read: 0, copy: 'current', shape: '2d' } as const
      const compare: Sampler = { filter: 'linear', mip: 'nearest', compare: 'greater-equal' }
      const linked = program(
        cover(),
        `uniform highp sampler2DShadow lit;
         uniform highp sampler2D raw;
         ${paint(`vec4(
           texture(lit, vec3(gl_FragCoord.xy / 4.0, 0.3)),
           texture(lit, vec3(gl_FragCoord.xy / 4.0, 0.5)),
           texture(raw, gl_FragCoord.xy / 4.0).r,
           texelFetch(raw, ivec2(gl_FragCoord.xy), 0).r)`)}`,
        [
          { ...map, name: 'lit', sample: 'compare' },
          { ...map, name: 'raw', sample: 'depth' },
          { kind: 'sampler', name: 'comparing', sampler: compare },
          { kind: 'sampler', name: 'point', sampler: { filter: 'nearest' } },
        ],
        [
          { uniform: 'lit', texture: 'lit', sampler: 'comparing' },
          { uniform: 'raw', texture: 'raw', sampler: 'point' },
        ],
      )
      const pipeline = await device.createPipeline({
        program: linked,
        targets: [{ format: 'rgba16float' }],
        raster: flat,
      })
      const bindings: Bound[] = [
        { kind: 'texture', texture: depth },
        { kind: 'texture', texture: depth },
        { kind: 'sampler', sampler: compare },
        { kind: 'sampler', sampler: { filter: 'nearest' } },
      ]
      const encoder = device.begin(0)
      encoder.raster({
        label: 'map',
        colors: [],
        depth: { ...at(depth), load: 'clear', clear: 0, write: true },
        viewport: full(4),
        batches: [batch(fill)],
      })
      encoder.raster({
        label: 'read',
        colors: [clear(at(target))],
        viewport: full(4),
        batches: [batch(pipeline, { bindings })],
      })
      const pixels = encoder.read(at(target))
      encoder.submit()
      return numbers((await pixels).data).slice(0, 16)
    }),

  /** A pass that tests against a depth target and samples it, before and after it changed. */
  readOnlyDepth: () =>
    scene(async (device) => {
      const depth = device.createTexture(texture({ label: 'depth', format: 'depth32float' }))
      const target = device.createTexture(texture())
      const linked = program(
        cover(0.5),
        'uniform highp sampler2D scene;\n' + paint('vec4(texelFetch(scene, ivec2(0), 0).r, 0, 0, 1)'),
        [{ kind: 'texture', name: 'scene', read: 0, copy: 'current', shape: '2d', sample: 'depth' }],
        [{ uniform: 'scene', texture: 'scene', sampler: null }],
      )
      const pipeline = await device.createPipeline({
        program: linked,
        targets: [{ format: 'rgba16float', blend: 'add' }],
        raster: { ...flat, depth: { format: 'depth32float', write: false, compare: 'greater-equal' } },
      })
      const encoder = device.begin(0)
      const results = []
      for (const value of [0.25, 0.375, 0.75]) {
        encoder.raster({
          label: 'depth',
          colors: [],
          depth: { ...at(depth), load: 'clear', clear: value, write: true },
          viewport: full(4),
          batches: [],
        })
        encoder.raster({
          label: 'water',
          colors: [clear(at(target))],
          depth: { ...at(depth), load: 'load', clear: 0, write: false },
          viewport: full(4),
          batches: [1, 2].map(() =>
            batch(pipeline, { bindings: [{ kind: 'texture', texture: depth }] }),
          ),
        })
        results.push(encoder.read(at(target), full(1)))
      }
      encoder.submit()
      const pixels = (await Promise.all(results)).map(({ data }) => data[0])
      device.release(depth)
      device.release(target)
      device.release(pipeline)
      return { pixels, left: device.statistics }
    }),

  blending: () =>
    scene(async (device) => {
      const source = 'vec4(0.5, 0.25, 0.125, 0.5)'
      const under = [0.25, 0.5, 0.75, 0.5]
      const modes: Blend[] = ['add', 'over', 'premultiplied', 'multiply', 'min', 'max']
      const result: Record<string, number[]> = {}
      const linked = program(cover(), paint(source))
      for (const blend of modes) {
        const target = device.createTexture(texture())
        const pipeline = await device.createPipeline({
          program: linked,
          targets: [{ format: 'rgba16float', blend }],
          raster: flat,
        })
        const encoder = device.begin(0)
        encoder.raster({
          label: blend,
          colors: [clear(at(target), under)],
          viewport: full(4),
          batches: [batch(pipeline)],
        })
        const pixels = encoder.read(at(target), full(1))
        encoder.submit()
        result[blend] = numbers((await pixels).data)
      }
      const two = program(
        cover(),
        `layout(location = 0) out vec4 a;
         layout(location = 1) out vec4 b;
         void main() { a = ${source}; b = ${source}; }`,
      )
      const mixed: PipelineDescription = {
        program: two,
        targets: [{ format: 'rgba16float', blend: 'add' }, { format: 'rgba16float' }],
        raster: flat,
      }
      const [a, b] = [device.createTexture(texture()), device.createTexture(texture())]
      const pipeline = await device.createPipeline(mixed)
      const encoder = device.begin(0)
      encoder.raster({
        label: 'mixed',
        colors: [clear(at(a), under), clear(at(b), under)],
        viewport: full(4),
        batches: [batch(pipeline)],
      })
      const both = [encoder.read(at(a), full(1)), encoder.read(at(b), full(1))]
      encoder.submit()
      const [first, second] = await Promise.all(both)
      return {
        modes: result,
        mixed: [numbers(first!.data), numbers(second!.data)],
        refused: await scene((weak) => reason(() => weak.createPipeline(mixed)), {
          without: ['OES_draw_buffers_indexed'],
        }),
      }
    }),

  /** Quads from vertex, index and instance buffers, drawn by records the host wrote. */
  geometry: (options: WebGL2Options) =>
    scene(async (device) => {
      const numbered = (index: boolean) =>
        program(
          `layout(location = 0) in vec2 corner;
           layout(location = 1) in float column;
           layout(location = 2) in uvec2 tint;
           flat out uvec2 shade;
           flat out uint record;
           void main() {
             shade = tint;
             record = ${index ? glsl.drawIndex : '0u'};
             float x = (column + corner.x) / 4.0 * 2.0 - 1.0;
             float y = 1.0 - (float(record) + corner.y) / 4.0 * 2.0;
             gl_Position = place(vec4(x, y, 0.5, 1.0));
           }`,
          `flat in uvec2 shade;
           flat in uint record;
           ${paint('uvec4(shade, record, 1u)', 'uvec4')}`,
          index ? [{ kind: 'draw' }] : [],
        )
      const target = device.createTexture(texture({ format: 'rgba32uint' }))
      const buffer = (usage: 'vertex' | 'index' | 'indirect', data: Float32Array | Uint32Array) => {
        const item = device.createBuffer({
          label: usage,
          bytes: data.byteLength,
          words: 1,
          usage: [usage],
        })
        device.writeBuffer(item, 0, data)
        return item
      }
      const corners = buffer('vertex', new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]))
      const packed = new Uint32Array(12)
      const floats = new Float32Array(packed.buffer)
      for (let i = 0; i < 4; i++) {
        floats[i * 3] = i
        packed.set([10 + i, 0x80000000 + i], i * 3 + 1)
      }
      const instances = buffer('vertex', packed)
      const indices = buffer('index', new Uint32Array([9, 9, 0, 2, 1, 1, 2, 3]))
      const args = buffer(
        'indirect',
        new Uint32Array([6, 9, 0, 0, 0, 6, 2, 2, 0, 0, 6, 0, 2, 0, 0, 3, 4, 2, 0, 0]),
      )
      const describe = (index: boolean): PipelineDescription => ({
        program: numbered(index),
        targets: [{ format: 'rgba32uint' }],
        raster: {
          ...flat,
          cull: 'back',
          vertices: [
            { stride: 8, step: 'vertex', attributes: [{ location: 0, offset: 0, type: 'vec2f' }] },
            {
              stride: 12,
              step: 'instance',
              attributes: [
                { location: 1, offset: 0, type: 'f32' },
                { location: 2, offset: 4, type: 'vec2u' },
              ],
            },
          ],
        },
      })
      const draw = async (index: boolean, work: DeviceDraw) => {
        const pipeline = await device.createPipeline(describe(index))
        const encoder = device.begin(0)
        encoder.raster({
          label: 'quads',
          colors: [clear(at(target))],
          viewport: full(4),
          batches: [
            batch(pipeline, {
              bindings: index ? [null] : [],
              vertices: [corners, instances],
              indices,
              draw: work,
            }),
          ],
        })
        const pixels = encoder.read(at(target))
        encoder.submit()
        const { data } = await pixels
        return Array.from({ length: 16 }, (_, i) => numbers(data.slice(i * 4, i * 4 + 4)).join())
      }
      const records = { kind: 'indirect', args, first: 1, count: 3, indexed: true } as const
      const result = {
        direct: await draw(false, { kind: 'indexed', count: 6, first: 2, instances: 3 }),
        numbered: await draw(true, records),
        plain: await draw(false, records),
      }
      device.writeBuffer(args, 20 + 12, new Uint32Array([5]))
      return { ...result, based: await reason(() => draw(true, records)) }
    }, options),

  /** Uploads one texel per format and reads it back as a shader would see it. */
  formats: () =>
    scene(async (device) => {
      const values: [Format, ArrayBufferView][] = [
        ['r8unorm', new Uint8Array([51])],
        ['rg8unorm', new Uint8Array([51, 255])],
        ['rgba8unorm', new Uint8Array([51, 255, 0, 102])],
        ['rgba8unorm-srgb', new Uint8Array([188, 255, 0, 102])],
        ['rgb10a2unorm', new Uint32Array([(1 << 30) | (1023 << 10) | 341])],
        ['r16float', new Uint16Array([0x4000])],
        ['rg16float', new Uint16Array([0x4000, 0xbc00])],
        ['rgba16float', new Uint16Array([0x4000, 0xbc00, 0x3800, 0x3c00])],
        ['r32float', new Float32Array([1e10])],
        ['rg32float', new Float32Array([1e10, -3])],
        ['rgba32float', new Float32Array([1e10, -3, 0.5, 2])],
        ['r32uint', new Uint32Array([4e9])],
        ['rg32uint', new Uint32Array([4e9, 1])],
        ['rgba32uint', new Uint32Array([4e9, 1, 2, 3])],
        ['rgba8uint', new Uint8Array([200, 1, 2, 3])],
      ]
      const result: Record<string, number[]> = {}
      for (const [format, data] of values) {
        const item = device.createTexture(texture({ format, width: 2, height: 2 }))
        device.writeTexture(at(item), { x: 1, y: 0, width: 1, height: 1 }, data)
        const encoder = device.begin(0)
        const pixels = encoder.read(at(item), { x: 1, y: 0, width: 1, height: 1 })
        encoder.submit()
        result[format] = numbers((await pixels).data)
      }
      return result
    }),

  copies: () =>
    scene(async (device) => {
      const ramp = Uint8Array.from({ length: 64 }, (_, i) => i * 4)
      // Every byte value there is, once per channel or more.
      const all = Uint8Array.from({ length: 1024 }, (_, i) => i + (i >> 8))
      const array = { shape: '2d-array', depth: 3 } as const
      const from = device.createTexture(texture({ format: 'rgba8unorm', ...array }))
      const same = device.createTexture(texture({ format: 'rgba8unorm', ...array }))
      const large = { width: 16, height: 16 }
      const plain = device.createTexture(texture({ format: 'rgba8unorm', ...large }))
      const srgb = device.createTexture(texture({ format: 'rgba8unorm-srgb', ...large }))
      const back = device.createTexture(texture({ format: 'rgba8unorm', ...large }))
      device.writeTexture(at(plain), full(16), all)
      for (const layer of [1, 2])
        device.writeTexture(
          at(from, 0, layer),
          full(4),
          ramp.map((v) => v + layer),
        )
      const depth = { format: 'depth32float', mips: 2 } as const
      const [a, b] = [device.createTexture(texture(depth)), device.createTexture(texture(depth))]
      const encoder = device.begin(0)
      encoder.copyTexture(at(from, 0, 1), at(same, 0, 0), 3, 2, 2)
      encoder.copyTexture(at(plain), at(srgb), 16, 16)
      encoder.copyTexture(at(srgb), at(back), 16, 16)
      for (const mip of [0, 1]) {
        encoder.raster({
          label: 'depth',
          colors: [],
          depth: { ...at(a, mip), load: 'clear', clear: 0.25 + mip / 2, write: true },
          viewport: full(4 >> mip),
          batches: [],
        })
        encoder.copyTexture(at(a, mip), at(b, mip), 4 >> mip, 4 >> mip)
      }
      const reads = [at(same, 0, 0), at(same, 0, 1), at(same, 0, 2), at(back)].map((target) =>
        encoder.read(target),
      )
      const decoded = encoder.read(at(srgb))
      const depths = [encoder.read(at(b), full(1)), encoder.read(at(b, 1), full(1))]
      encoder.submit()
      const bytes = (await Promise.all(reads)).map(({ data }) =>
        numbers(data).map((value) => Math.round(value * 255)),
      )
      return {
        first: bytes[0],
        second: bytes[1],
        third: bytes[2],
        back: bytes[3],
        ramp: numbers(ramp as never),
        all: numbers(all as never),
        decoded: numbers((await decoded).data),
        depths: (await Promise.all(depths)).map(({ data }) => data[0]),
      }
    }),

  /** Rows red, green, blue and white from the top, drawn onto a visible canvas. */
  present: async (size: number) => {
    const canvas = document.createElement('canvas')
    return scene(
      async (device) => {
        device.resize(size, size)
        const image = device.createTexture(texture({ format: 'rgba8unorm' }))
        const rows = [
          [255, 0, 0, 255],
          [0, 255, 0, 255],
          [0, 0, 255, 255],
          [255, 255, 255, 255],
        ]
        device.writeTexture(
          at(image),
          full(4),
          new Uint8Array(rows.flatMap((row) => Array(4).fill(row).flat())),
        )
        const encoder = device.begin(0)
        encoder.present(image)
        encoder.submit()
        const copy = document.createElement('canvas')
        copy.width = copy.height = size
        const context = copy.getContext('2d', { willReadFrequently: true })!
        context.drawImage(canvas, 0, 0)
        return [0, 1, 2, 3].map((row) =>
          numbers(context.getImageData(0, Math.floor(((row + 0.5) * size) / 4), 1, 1).data as never),
        )
      },
      { canvas },
    )
  },

  /** Host writes keep their place between passes, and every batch has its own uniforms. */
  order: () =>
    scene(async (device) => {
      const target = device.createTexture(texture({ width: 64, height: 1, format: 'r32float' }))
      const table = device.createBuffer({ label: 'table', bytes: 16, words: 1, usage: ['storage'] })
      const linked = program(
        cover(),
        `${block('float column; float value;')}
         uniform highp usampler2D words;
         out vec4 color;
         void main() {
           if (int(gl_FragCoord.x) != int(u.column)) discard;
           color = vec4(u.value + float(texelFetch(words, ivec2(0), 0).x));
         }`,
        [uniforms(16), { kind: 'buffer', name: 'words', read: 0, words: 1 }],
        [{ uniform: 'words', texture: 'words', sampler: null }],
      )
      const pipeline = await device.createPipeline({
        program: linked,
        targets: [{ format: 'r32float' }],
        raster: flat,
      })
      const reads = []
      const encoder = device.begin(0)
      const values = new Float32Array(4)
      const bytes = new Uint8Array(values.buffer)
      for (const base of [1000, 2000]) {
        device.writeBuffer(table, 0, new Uint32Array([base]))
        for (let column = 0; column < 64; column++) {
          // The same memory again and again: the encoder has to take a copy.
          values.set([column, column / 2])
          encoder.raster({
            label: 'column',
            colors: [keep(at(target))],
            viewport: { x: 0, y: 0, width: 64, height: 1 },
            batches: [
              batch(pipeline, {
                bindings: [
                  { kind: 'uniform', bytes },
                  { kind: 'buffer', buffer: table },
                ],
              }),
            ],
          })
        }
        reads.push(encoder.read(at(target)))
      }
      encoder.submit()
      return (await Promise.all(reads)).map(({ data }) => {
        const red = numbers(data).filter((_, i) => i % 4 === 0)
        return red.every((value, i) => value === red[0]! + i / 2) ? red[0] : red
      })
    }),

  faults: () =>
    scene(async (device) => {
      const broken = program(cover(), 'out vec4 color;\nvoid main() {\n  color = vec4(missing);\n}')
      const unlinked = program(cover(), 'in vec3 nowhere;\n' + paint('vec4(nowhere, 1)'))
      const loose = program(cover(), 'uniform float gain;\n' + paint('vec4(gain)'))
      const build = (linked: LinkedProgram, format: Format = 'rgba16float') =>
        reason(() => device.createPipeline({ program: linked, targets: [{ format }], raster: flat }))
      const chain = device.createTexture(texture({ mips: 3 }))
      const target = device.createTexture(texture())
      const map = {
        kind: 'texture',
        read: 0,
        copy: 'current',
        shape: '2d',
        sample: 'unfilterable',
      } as const
      const pair = await device.createPipeline({
        program: program(
          cover(),
          'uniform highp sampler2D a;\nuniform highp sampler2D b;\n' +
            paint('texelFetch(a, ivec2(0), 0) + texelFetch(b, ivec2(0), 0)'),
          [
            { ...map, name: 'a' },
            { ...map, name: 'b' },
          ],
          [
            { uniform: 'a', texture: 'a', sampler: null },
            { uniform: 'b', texture: 'b', sampler: null },
          ],
        ),
        targets: [{ format: 'rgba16float' }],
        raster: flat,
      })
      const pass = (colors: RasterWork['colors'], mips: number[]): RasterWork => ({
        label: 'pair',
        colors,
        viewport: full(4),
        batches: [
          batch(pair, { bindings: mips.map((mip) => ({ kind: 'texture', texture: chain, mip })) }),
        ],
      })
      const encoder = device.begin(0)
      const compute = await reason(() =>
        encoder.compute({ label: 'cull', pipeline: pair, bindings: [], workgroups: [1, 1, 1] }),
      )
      const feedback = await reason(() => encoder.raster(pass([clear(at(chain))], [0, 0])))
      const present = await reason(() => encoder.present(target))
      const dropped = reason(() => encoder.read(at(target)))
      device.begin(1).submit()
      const closed = await reason(() => encoder.submit())
      device.release(target)
      return {
        broken: await build(broken),
        unlinked: await build(unlinked),
        loose: await build(loose),
        compute,
        feedback,
        present,
        dropped: await dropped,
        closed,
        released: await reason(() => device.writeTexture(at(target), full(4), new Uint8Array(128))),
        store: await reason(() => device.createTexture(texture({ store: true }))),
      }
    }),

  /** Pixels cost sines, so that the time grows with the number of layers. */
  timing: () =>
    scene(
      async (device) => {
        const target = device.createTexture(texture({ width: 1024, height: 512 }))
        const pipeline = await device.createPipeline({
          program: program(
            cover(),
            `out vec4 color;
             void main() {
               float a = 0.0;
               for (int i = 0; i < 64; i++) a += sin(gl_FragCoord.x * float(i) + a) * 0.001;
               color = vec4(a);
             }`,
          ),
          targets: [{ format: 'rgba16float', blend: 'add' }],
          raster: flat,
        })
        const before = device.timing()
        const measure = async (layers: number) => {
          const samples: number[] = []
          for (let frame = 1; frame <= 8; frame++) {
            const encoder = device.begin(layers * 100 + frame)
            for (const label of ['first', 'second'])
              encoder.raster({
                label,
                colors: [clear(at(target))],
                viewport: { x: 0, y: 0, width: 1024, height: 512 },
                batches: Array.from({ length: layers }, () => batch(pipeline)),
              })
            encoder.submit()
            await device.idle()
            // The length of a frame that is still being drawn is not known yet.
            await new Promise((resolve) => setTimeout(resolve, 20))
            const timing = device.timing()
            if (timing?.gpu) samples.push(timing.gpu)
          }
          return samples.sort((a, b) => a - b)[samples.length >> 1] ?? null
        }
        const [light, heavy] = [await measure(1), await measure(20)]
        return { before, light, heavy, last: device.timing() }
      },
      { debug: false },
    ),
  untimed: () =>
    scene(
      async (device) => {
        const target = device.createTexture(texture())
        const encoder = device.begin(3)
        encoder.raster({ label: 'a', colors: [clear(at(target))], viewport: full(4), batches: [] })
        encoder.submit()
        return device.timing()
      },
      { timing: false },
    ),

  async loss() {
    const canvas = document.createElement('canvas')
    const device = await createWebGL2Device({ canvas })
    const target = device.createTexture(texture())
    const encoder = device.begin(0)
    const pending = reason(() => encoder.read(at(target)))
    encoder.submit()
    const extension = device.gpu.getExtension('WEBGL_lose_context')!
    extension.loseContext()
    const reported = (await device.lost).length > 0
    const after = await reason(() => device.createTexture(texture()))
    const begin = await reason(() => device.begin(1))
    await device.idle()
    device.release(target)
    device.dispose()
    setTimeout(() => extension.restoreContext(), 20)
    const revived = await createWebGL2Device({ canvas, debug: true })
    const again = revived.createTexture(texture())
    const next = revived.begin(0)
    next.raster({
      label: 'again',
      colors: [clear(at(again), [1, 2, 3, 4])],
      viewport: full(4),
      batches: [],
    })
    const pixels = next.read(at(again), full(1))
    next.submit()
    const color = numbers((await pixels).data)
    revived.dispose()
    const closed = await revived.lost
    return { reported, pending: await pending, after, begin, color, closed }
  },

  async unavailable() {
    const canvas = document.createElement('canvas')
    canvas.getContext('2d')
    const result = await createWebGL2DeviceResult({ canvas })
    return result.ok ? null : result.error.code
  },

  /** Everything a device allocates goes away with what was released. */
  leaks: () =>
    scene(async (device) => {
      const linked = program(
        `layout(location = 0) in float value;\nvoid main() { gl_Position = place(vec4(value)); }`,
        paint('vec4(1)'),
      )
      for (let round = 0; round < 3; round++) {
        const target = device.createTexture(texture())
        const vertices = device.createBuffer({
          label: 'v',
          bytes: 12,
          words: 1,
          usage: ['vertex', 'storage'],
        })
        const pipelines = await Promise.all(
          (['none', 'back'] as const).map((cull) =>
            device.createPipeline({
              program: linked,
              targets: [{ format: 'rgba16float' }],
              raster: {
                ...flat,
                cull,
                vertices: [
                  {
                    stride: 4,
                    step: 'vertex',
                    attributes: [{ location: 0, offset: 0, type: 'f32' }],
                  },
                ],
              },
            }),
          ),
        )
        const encoder = device.begin(round)
        encoder.raster({
          label: 'use',
          colors: [clear(at(target))],
          viewport: full(4),
          batches: pipelines.map((pipeline) => batch(pipeline, { vertices: [vertices] })),
        })
        // Released while recorded, which must not disturb the pass.
        for (const item of [target, vertices, ...pipelines]) device.release(item)
        encoder.submit()
      }
      return device.statistics
    }),
}

export type Scenes = typeof scenes
Object.assign(globalThis, { scenes })
