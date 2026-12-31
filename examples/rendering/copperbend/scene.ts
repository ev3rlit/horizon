import * as representation from '@everlight/rendering/representation'
import * as graphics from '@everlight/rendering'
import * as host from '@everlight/rendering/host'
import type { Device } from '@everlight/rendering/device'
import { planting, type Cover } from './forest'
import { grid, type Basin } from './basin'
import { materials, levels, sizes } from './materials'
import { atmosphere, film, valley } from './light'
import { trees } from './trees'
import { strata, undergrowth, reachScale, pixelSlope } from './understory'
import { prairie } from './prairie'
import { bank } from './bars'
import { caster, size } from './sun'
import { layers, selection, type Layer } from './selection'
import { lens, type Pose } from './route'

const world: host.RenderWorld = {
  id: 'copperbend',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const { feature, pass, read, write, buffer, texture, extent, sampler, vec4f, input } = graphics
const names = Object.keys(sizes) as (keyof typeof sizes)[]
const source = (key: Layer) => key + 'Roots'
const mesh = (key: Layer) => key + 'Mesh'

export function copperbend(land: Basin, h: 1080 | 2160, transfer?: 'full' | 'pages') {
  const visible = selection(land, h, transfer)
  const info = {
    eye: [0, 0, 0, 0],
    look: [1, 0, 0, 1],
    origin: [0, 0, 0, 0],
    growth: [1, 1, 1, land.key],
    optics: [0, 1, 0, 0],
  }
  function cameraAt(pose: Pose, t: number, density: number, cover: Cover = planting) {
    const { grass, detail, farGrass } = cover
    info.eye = [pose.x, pose.y, pose.s, t]
    info.look = [Math.cos(pose.yaw), -Math.sin(pose.yaw), 0, density]
    info.growth = [Number(grass), reachScale(h, pose.fov), Number(detail), land.key % 65536]
    info.optics = [pixelSlope(h, pose.fov), Number(farGrass && grass), 0, 0]
    info.origin = visible.update(pose, density, cover)
    info.look[2] = Number(visible.count('casters') > 0)
    return lens(pose)
  }
  const images = materials()
  function seed(ctx: host.HostContext) {
    ctx.writeTexture('basinMap', { x: 0, y: 0, width: grid.side, height: grid.side }, land.map)
    for (const key of layers) ctx.writeBuffer(mesh(key), 0, visible.mesh[key])
    for (const key of names)
      images[key].forEach((image, mip) => {
        const side = sizes[key] >> mip
        ctx.writeTexture(key, { x: 0, y: 0, width: side, height: side, mip }, image)
      })
  }
  function choose(ctx: host.HostContext) {
    const { cache, writers } = ctx.state('view', () => ({
      cache: new Map<string, { generation: number | null; data: (typeof visible.data)[Layer] }>(),
      writers: new Map<string, ReturnType<typeof representation.instanceBuffer>>(),
    }))
    for (const key of layers) {
      const name = source(key),
        generation = ctx.generation(name)
      const data = visible.data[key],
        saved = cache.get(name)
      if (saved?.generation === generation && data === saved.data) continue
      cache.delete(name)
      if (ArrayBuffer.isView(data)) {
        if (data.length) ctx.writeBuffer(name, 0, data)
      } else {
        let writer = writers.get(name)
        if (!writer) {
          writer = representation.instanceBuffer({
            buffer: name,
            capacity: visible.capacity[key],
            words: key === 'banks' || undergrowth(key) ? 4 : 2,
          })
          writers.set(name, writer)
        }
        writer.write(ctx, data)
      }
      ctx.afterSubmit(() => cache.set(name, { generation, data }))
    }
  }
  const module: host.HostModule = {
    id: 'copperbend',
    operations: { 'copperbend.seed': seed, 'copperbend.choose': choose },
    inputs: {
      'copperbend.eye': () => info.eye,
      'copperbend.optics': () => info.optics,
      'copperbend.growth': () => info.growth,
      'copperbend.look': () => info.look,
      'copperbend.origin': () => info.origin,
      ...Object.fromEntries(
        layers.flatMap((id) => [
          [
            'copperbend.' + id,
            () => (id === 'casters' ? Math.max(1, visible.count(id)) : visible.count(id)),
          ],
          ['copperbend.' + id + '.active', () => Number(visible.count(id) > 0)],
        ]),
      ),
    },
  }
  const once = graphics.lifetime.external()
  const stages = [
    'valley',
    'banks',
    'buds',
    'twigs',
    'boughs',
    'crowns',
    'moments',
    ...strata,
    'plumes',
    'atmosphere',
  ]
  const draw = (id: string, reads: string[]) => ({
    uniforms: {
      eye: vec4f(input('copperbend.eye')),
      optics: vec4f(input('copperbend.optics')),
      growth: vec4f(input('copperbend.growth')),
      look: vec4f(input('copperbend.look')),
      origin: vec4f(input('copperbend.origin')),
    },
    reads: reads.map((key) => read(key)),
    writes: [write('radiance', id === 'valley' ? { stage: id } : { stage: id, mode: 'modify' })],
    samplers: { tiled: sampler({ address: 'repeat', filter: 'linear', mip: 'linear' }) },
    cull: 'none' as const,
    depth: { resource: 'depth', stage: id },
  })
  const instances = (id: Layer, maps: string[], program: string) =>
    pass.raster(id, {
      ...draw(id, maps),
      when: input('copperbend.' + id + '.active'),
      vertices: [{ buffer: source(id), step: 'instance', attributes: [{ field: 'root', location: 0 }] }],
      indices: mesh(id),
      draw: { kind: 'indexed', count: visible.mesh[id].length, instances: input('copperbend.' + id) },
      program,
    })
  const document = graphics.render.define(
    'copperbend',
    feature(
      'survey',
      {
        category: 'terrain',
        description: 'A seeded watershed and the stand of trees rooted in each patch.',
      },
      graphics.cycle('plant', { update: graphics.update.once() }),
      texture('basinMap', {
        size: extent.fixed(grid.side, grid.side),
        format: 'rgba8unorm',
        lifetime: once,
      }),
      ...names.map((key) =>
        texture(key, {
          size: extent.fixed(sizes[key], sizes[key]),
          format: 'rgba8unorm',
          mips: levels,
          lifetime: once,
        }),
      ),
      ...layers.flatMap((id) => [
        buffer(mesh(id), {
          struct: 'Index' + id,
          fields: { vertex: 'u32' },
          usage: ['index'],
          count: visible.mesh[id].length,
          lifetime: once,
        }),
        buffer(source(id), {
          struct: 'Root' + id,
          fields: {
            root: id === 'valley' || id === 'banks' ? 'vec4f' : undergrowth(id) ? 'vec4u' : 'vec2u',
          },
          usage: ['vertex'],
          count: visible.capacity[id],
          lifetime: once,
        }),
      ]),
      pass.host('plantValley', {
        cycle: 'plant',
        operation: 'copperbend.seed',
        writes: ['basinMap', ...names, ...layers.map(mesh)].map((key) => write(key)),
      }),
      pass.host('chooseStands', {
        operation: 'copperbend.choose',
        writes: layers.map((id) => write(source(id), { mode: 'modify' })),
      }),
    ),
    feature(
      'basin',
      {
        category: 'environment',
        description: 'River, tree canopies and distant ridges share a reverse depth buffer.',
      },
      texture('sunMap', { format: 'depth32float', size: extent.fixed(size, size) }),
      pass.raster('sundial', {
        uniforms: { origin: vec4f(input('copperbend.origin')), look: vec4f(input('copperbend.look')) },
        cull: 'none',
        samplers: { tiled: sampler({ address: 'repeat', filter: 'linear', mip: 'linear' }) },
        reads: [read('foliage')],
        depth: { resource: 'sunMap', clear: 0 },
        vertices: [
          { buffer: source('casters'), step: 'instance', attributes: [{ field: 'root', location: 0 }] },
        ],
        indices: mesh('casters'),
        draw: { kind: 'indexed', count: 6, instances: input('copperbend.casters') },
        program: caster,
      }),
      texture('radiance', { size: extent.output(), format: 'rgba8unorm', stages }),
      texture('depth', {
        size: extent.output(),
        format: 'depth32float',
        stages,
        depthChain: { stages, initial: 0 },
      }),
      instances('valley', ['basinMap', 'weather', 'turf', 'sunMap'], valley),
      instances('banks', ['weather', 'foliage', 'sunMap'], bank),
      instances('buds', ['tips', 'sunMap'], trees('buds')),
      instances('twigs', ['branch', 'weather', 'sunMap'], trees('twigs')),
      instances('boughs', ['foliage', 'branch', 'weather', 'sunMap'], trees('boughs')),
      instances('crowns', ['foliage', 'sunMap'], trees('crowns')),
      instances('moments', ['foliage'], trees('moments')),
      ...strata.map((key) =>
        instances(
          key,
          ['weather', 'sunMap', ...(key === 'tufts' || key === 'drifts' ? ['grasses'] : [])],
          prairie(key),
        ),
      ),
      instances('plumes', ['basinMap', 'weather', 'sunMap', 'grasses'], prairie('plumes')),
      pass.raster('atmosphere', {
        ...draw('atmosphere', ['weather']),
        draw: { kind: 'vertices', count: 3 },
        program: atmosphere,
      }),
    ),
    feature(
      'optics',
      { category: 'post', description: 'Native resolution edge filter and exposure.' },
      texture('image', { size: extent.output(), format: 'rgba8unorm' }),
      pass.image('develop', {
        uniforms: { eye: vec4f(input('copperbend.eye')), origin: vec4f(input('copperbend.origin')) },
        reads: [
          read('radiance'),
          read('depth', { as: 'depths' }),
          read('weather'),
          read('sunMap'),
          read('basinMap'),
        ],
        writes: [write('image')],
        samplers: {
          glass: sampler({ filter: 'linear' }),
          tiled: sampler({ address: 'repeat', filter: 'linear', mip: 'linear' }),
        },
        program: film,
      }),
      pass.present('display', { from: 'image' }),
    ),
  )
  function mount(device: Device) {
    const owner = host.createBufferResidency(device, {
      device: 'copperbend',
      bytes: 1536 * 2 ** 20,
      uploadBytes: 16 * 2 ** 20,
    })
    const renderer = host.createRenderer({
      device,
      modules: [module],
      residency: owner,
      execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
    })
    return { renderer, owner }
  }
  return { view: { id: 'reach', world, document }, cameraAt, mount, visible }
}
