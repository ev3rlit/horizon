import { EngineFault } from '../src/engine'
import {
  createRecordingDevice,
  type RecordedCommand,
  type RecordingOptions,
} from '../src/device/recording'
import {
  boxMesh,
  createRenderer,
  sceneData,
  type Camera,
  type RendererOptions,
  type RenderWorld,
  type ViewOptions,
} from '../src/host'
import {
  debugView,
  extent,
  f32,
  feature,
  input,
  lever,
  lifetime,
  material,
  module,
  pass,
  read,
  render,
  slot,
  texture,
  wgsl,
  write,
  type Document,
} from '../src/index'

/** Boxes with one pipeline per material, depth and a linear colour. */
export const geometry = feature(
  'geometry',
  { category: 'geometry', description: 'Draws the instances of the world.' },
  texture('scene.depth', { format: 'depth32float', lifetime: lifetime.frame() }),
  texture('scene.color', { format: 'rgba16float' }),
  slot('material.surface', {
    description: 'Colour of a surface.',
    signature: 'fn material_surface(p: vec3f) -> vec3f',
    fallback: 'return vec3f(1.0);',
  }),
  pass.raster('geometry.draw', {
    materials: 'opaque',
    writes: [write('scene.color', { as: 'color', clear: [0, 0, 0, 0] })],
    depth: { resource: 'scene.depth', clear: 0 },
    vertices: [{ buffer: 'scene.vertices', attributes: [{ location: 0, field: 'position' }] }],
    indices: 'scene.indices',
    draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
    program: {
      uses: ['scene.transforms', 'scene.batching', 'material.surface'],
      code: wgsl`
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) place: vec3f,
        }
        @vertex
        fn vertex(@location(0) p: vec3f, @builtin(instance_index) i: u32) -> Vertex {
          let place = scene_position(scene_member(draw.index, i), p);
          return Vertex(view.viewProjection * vec4f(place, 1.0), place);
        }
        @fragment
        fn fragment(in: Vertex) -> Out {
          return Out(vec4f(material_surface(in.place), 1.0));
        }
      `,
    },
  }),
  debugView('depth', {
    description: 'Reversed depth.',
    resource: 'scene.depth',
    show: 'vec3f(value.x * 4.0)',
  }),
)
export const paint = (id: string, color: string) =>
  material(id, {
    sets: ['opaque'],
    modules: [
      module(`${id}.surface`, {
        description: 'One colour.',
        fills: 'material.surface',
        code: `fn material_surface(p: vec3f) -> vec3f {\n  return ${color};\n}\n`,
      }),
    ],
  })
/** Blends each frame with the one before. */
export const temporal = feature(
  'temporal',
  { category: 'temporal', description: 'Averages frames.' },
  texture('scene.resolved', { format: 'rgba16float', lifetime: lifetime.history(1) }),
  pass.image('temporal.resolve', {
    reads: [
      read('scene.color', { as: 'color' }),
      read('scene.resolved', { as: 'history', previous: 1 }),
    ],
    writes: [write('scene.resolved', { as: 'resolved' })],
    uniforms: { weight: f32(0.9) },
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        let now = textureLoad(color, vec2i(id.xy), 0);
        let old = textureLoad(history, vec2i(id.xy), 0);
        return Out(select(now, mix(now, old, u.weight), valid_history));
      }
    `,
  }),
  lever('temporal.weight', {
    description: 'Share of the history.',
    controls: { kind: 'uniform', pass: 'temporal.resolve', name: 'weight' },
    levels: [0.5, 0.9],
  }),
)
/** Encodes a linear texture for the screen and shows it. */
export const output = (source: string, scale = 1) =>
  feature(
    'output',
    { category: 'output', description: 'Shows a texture.' },
    texture('display.color', {
      format: 'rgba8unorm',
      size: extent.output(),
      lifetime: lifetime.frame(),
    }),
    pass.image('output.encode', {
      reads: [read(source, { as: 'source' })],
      writes: [write('display.color', { as: 'color' })],
      uniforms: { exposure: f32(input('camera.exposure')) },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let size = vec2f(textureDimensions(source, 0));
          let at = vec2i((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy) * size);
          let linear = textureLoad(source, at, 0).rgb * ${scale.toFixed(4)} * max(u.exposure, 1.0);
          return Out(vec4f(pow(saturate(linear), vec3f(1.0 / 2.2)), 1.0));
        }
      `,
    }),
    pass.present('output.present', { from: 'display.color' }),
  )

export const basic: Document = render.define(
  'basic',
  sceneData({ textureSize: 64 }),
  geometry,
  temporal,
  output('scene.resolved'),
  paint('red', 'vec3f(1.0, 0.1, 0.1)'),
  paint('blue', 'vec3f(0.1, 0.1, 1.0)'),
)

export const camera: Camera = {
  position: [0, 0, 10],
  rotation: [0, 0, 0, 1],
  fov: Math.PI / 3,
  near: 0.1,
}
export const world = (id = 'world', change: Partial<RenderWorld> = {}): RenderWorld => ({
  id,
  revision: 1,
  meshes: [boxMesh('box', 2)],
  textures: [],
  surfaces: [
    { id: 'left', program: 'red' },
    { id: 'right', program: 'blue' },
  ],
  instances: [
    { id: 'a', mesh: 'box', surface: 'left', position: [-3, 0, 0] },
    { id: 'b', mesh: 'box', surface: 'right', position: [3, 0, 0] },
  ],
  lights: [],
  environment: {},
  ...change,
})

type Named<K extends RecordedCommand['kind']> = Extract<RecordedCommand, { kind: K }>
/** A renderer on a recording device, with short ways to ask what it did. */
export function setup(options: Partial<RendererOptions> & { recording?: RecordingOptions } = {}) {
  const { recording, ...rest } = options
  const device = createRecordingDevice(recording)
  const renderer = createRenderer({ device, ...rest })
  return {
    device,
    renderer,
    view: (change: Partial<ViewOptions> = {}) =>
      renderer.view({ id: 'main', world: world(), document: basic, camera, size: [64, 32], ...change }),
    all: <K extends RecordedCommand['kind']>(kind: K) =>
      device.commands.filter((item): item is Named<K> => item.kind === kind),
    /** The draws and dispatches with a label, oldest first. */
    work: (label: string) =>
      device.commands.filter(
        (item): item is Named<'raster' | 'compute'> =>
          (item.kind === 'raster' || item.kind === 'compute') && item.label === label,
      ),
  }
}
/** Runs frames of 1/60 s and returns the time of the next one. */
export function run(
  view: { render(frame: { time: number; delta: number; cut?: boolean }): void },
  count = 1,
  from = 0,
): number {
  for (let i = 0; i < count; i++) view.render({ time: (from + i) / 60, delta: 1 / 60 })
  return from + count
}
/** The uniforms of a piece of recorded work, by name. */
export function uniformsOf(
  work: Named<'raster' | 'compute'>,
): Readonly<Record<string, readonly number[]>> {
  const bindings = work.kind === 'compute' ? work.bindings : work.batches[0].bindings
  const block = bindings.find((item) => item.kind === 'uniform' && item.values)
  return block?.kind === 'uniform' ? (block.values ?? {}) : {}
}
export const codeOf = (code: string) => (error: unknown) =>
  error instanceof EngineFault && error.data.code === code
