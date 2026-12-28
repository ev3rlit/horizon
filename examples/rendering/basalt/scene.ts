import {
  render,
  feature,
  pass,
  read,
  write,
  cycle,
  update,
  texture,
  extent,
  lifetime,
  vec4f,
  input,
  buffer,
  sampler,
} from '@everlight/rendering'
import {
  createRenderer,
  type HostContext,
  type HostModule,
  type RenderWorld,
} from '@everlight/rendering/host'
import type { Device } from '@everlight/rendering/device'
import { shoreSide, shoreline } from './shore'
import { uploadRanges } from './residency'
import { coast, lens, type Island, type Pose } from './island'
import { archipelago, indices, layers, selection, type Layer } from './geometry'
import { sizes, levels, type Materials } from './materials'
import { horizon, film } from './light'
import { stones, offshore, slope } from './outcrop'
import { silk, leaves, sheaves } from './plumes'

const world: RenderWorld = {
  id: 'basaltReach',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const programmes = { stones, silk, leaves, sheaves }
const bindings = {
  stones: ['surveyMap', 'stoneMap', 'grainMap'],
  leaves: ['laminaMap'],
  silk: ['silkMap'],
  sheaves: ['silkMap'],
}
const maps = Object.keys(sizes) as (keyof typeof sizes)[]
const source = (id: Layer) => id + 'Roots'
const indexName = (id: string) => id + 'Mesh'

/** D22 BASALT REACH combines stable instance slots, partial buffer uploads and
 * wind-driven silvergrass on a volcanic coast with a shared shoreline map. */
export function basalt(land: Island) {
  const distant = archipelago()
  const coastMap = shoreline(land, distant)
  const geometry = { ...indices, offshore: distant.mesh }
  const visible = selection(land)
  const state = { eye: [0, 0, 0, 0], look: [1, 0, 1, 1] }
  function cameraAt(pose: Pose, time: number, wind: boolean, heightScale: number) {
    const camera = lens(pose, land)
    state.eye = [pose.x, camera.position[1], pose.z, time]
    state.look = [Math.cos(pose.yaw), -Math.sin(pose.yaw), Number(wind), heightScale]
    visible.update(pose)
    return camera
  }
  function module(images?: Materials): HostModule {
    function seed(ctx: HostContext) {
      for (const [id, data] of Object.entries(geometry)) ctx.writeBuffer(indexName(id), 0, data)
      ctx.writeBuffer('peaks', 0, distant.vertices)
      ctx.writeTexture('shoreMap', { x: 0, y: 0, width: shoreSide, height: shoreSide }, coastMap)
      ctx.writeTexture('surveyMap', { x: 0, y: 0, width: coast.side, height: coast.side }, land.samples)
      if (images)
        for (const key of maps)
          images[key].forEach((data, mip) => {
            const side = sizes[key] >> mip
            ctx.writeTexture(key, { x: 0, y: 0, width: side, height: side, mip }, data)
          })
    }
    function select(ctx: HostContext) {
      const cache = ctx.state(
        'view',
        () => new Map<string, { generation: number | null; data: Float32Array }>(),
      )
      for (const id of layers) {
        const name = source(id)
        const generation = ctx.generation(name)
        const data = visible.read(id),
          prev = cache.get(name)
        const old = prev?.generation === generation ? prev.data : undefined
        if (old === data) continue
        for (const { start, end } of uploadRanges(old, data))
          ctx.writeBuffer(name, start * 4, data.subarray(start, end))
        ctx.afterSubmit(() => {
          cache.set(name, { generation, data })
        })
      }
    }
    return {
      id: 'basalt',
      operations: { 'basalt.seed': seed, 'basalt.select': select },
      inputs: {
        'basalt.eye': () => state.eye,
        'basalt.look': () => state.look,
        ...Object.fromEntries(
          layers.flatMap((id) => [
            ['basalt.' + id, () => visible.read(id).length / 8],
            ['basalt.' + id + '.active', () => Number(visible.read(id).length > 0)],
          ]),
        ),
      },
    }
  }
  const once = lifetime.external()
  const stages = ['slope', 'offshore', ...layers, 'atmosphere']
  const draw = (id: string, inputs: string[]) => ({
    uniforms: { eye: vec4f(input('basalt.eye')), look: vec4f(input('basalt.look')) },
    reads: inputs.map((key) => read(key)),
    writes: [write('radiance', id === 'slope' ? { stage: id } : { stage: id, mode: 'modify' })],
    cull: 'none' as const,
    samplers: { tiled: sampler({ address: 'repeat', filter: 'linear', mip: 'linear' }) },
    depth: { resource: 'depth', stage: id },
  })
  const document = render.define(
    'basaltReach',
    feature(
      'survey',
      { category: 'terrain', description: 'Anchored shoreline, joint fields and root survey.' },
      cycle('planting', { update: update.once() }),
      texture('shoreMap', {
        size: extent.fixed(shoreSide, shoreSide),
        format: 'rgba8unorm',
        lifetime: once,
      }),
      texture('surveyMap', {
        size: extent.fixed(coast.side, coast.side),
        format: 'rgba8unorm',
        lifetime: once,
      }),
      ...maps.map((id) =>
        texture(id, {
          size: extent.fixed(sizes[id], sizes[id]),
          format: 'rgba8unorm',
          mips: levels,
          lifetime: once,
        }),
      ),
      ...Object.entries(geometry).map(([id, data]) =>
        buffer(indexName(id), {
          struct: 'Index' + id,
          fields: { vertex: 'u32' },
          usage: ['index'],
          count: data.length,
          lifetime: once,
        }),
      ),
      buffer('peaks', {
        struct: 'Peak',
        fields: { point: 'vec4f' },
        usage: ['vertex'],
        count: distant.vertices.length / 4,
        lifetime: once,
      }),
      ...layers.map((id) =>
        buffer(source(id), {
          struct: 'Root' + id,
          fields: { root: 'vec4f', variation: 'vec4f' },
          usage: ['vertex'],
          count: id === 'stones' ? land.rockCount : land.clumps,
          lifetime: once,
        }),
      ),
      pass.host('mapIsland', {
        cycle: 'planting',
        operation: 'basalt.seed',
        writes: ['surveyMap', 'shoreMap', 'peaks', ...maps, ...Object.keys(geometry).map(indexName)].map(
          (key) => write(key),
        ),
      }),
      pass.host('visibleCells', {
        operation: 'basalt.select',
        writes: layers.map((id) => write(source(id), { mode: 'modify' })),
      }),
    ),
    feature(
      'shore',
      {
        category: 'environment',
        description: 'Lava columns, grass, coastal shelves and ocean in one depth chain.',
      },
      texture('radiance', { size: extent.output(), format: 'rgba8unorm', stages }),
      texture('depth', {
        size: extent.output(),
        format: 'depth32float',
        stages,
        depthChain: { stages, initial: 0 },
      }),
      pass.raster('slope', {
        ...draw('slope', ['surveyMap', 'stoneMap', 'soilMap', 'turfMap', 'grainMap']),
        indices: indexName('slope'),
        draw: { kind: 'indexed', count: geometry.slope.length },
        program: slope,
      }),
      pass.raster('offshore', {
        ...draw('offshore', ['stoneMap', 'turfMap', 'grainMap']),
        vertices: [{ buffer: 'peaks', step: 'vertex', attributes: [{ field: 'point', location: 0 }] }],
        indices: indexName('offshore'),
        draw: { kind: 'indexed', count: geometry.offshore.length },
        program: offshore,
      }),
      ...layers.map((id) =>
        pass.raster(id, {
          ...draw(id, bindings[id]),
          when: input('basalt.' + id + '.active'),
          vertices: [
            {
              buffer: source(id),
              step: 'instance',
              attributes: [
                { field: 'root', location: 0 },
                { field: 'variation', location: 1 },
              ],
            },
          ],
          indices: indexName(id),
          draw: { kind: 'indexed', count: geometry[id].length, instances: input('basalt.' + id) },
          program: programmes[id],
        }),
      ),
      pass.raster('atmosphere', {
        ...draw('atmosphere', ['shoreMap']),
        draw: { kind: 'vertices', count: 3 },
        program: horizon,
      }),
    ),
    feature(
      'optics',
      { category: 'post', description: 'Native pixel filter and display.' },
      texture('image', { size: extent.output(), format: 'rgba8unorm' }),
      pass.image('develop', {
        reads: [read('radiance')],
        writes: [write('image')],
        samplers: { glass: sampler({ filter: 'linear' }) },
        program: film,
      }),
      pass.present('display', { from: 'image' }),
    ),
  )
  function mount(device: Device, images?: Materials) {
    return createRenderer({
      device,
      execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
      modules: [module(images)],
    })
  }
  return { view: { id: 'island', world, document }, cameraAt, mount, visible }
}
