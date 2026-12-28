import type { LensState } from './optics'
import { jointCapacity } from './boughs'
import { clumpTemplate, clumpCapacity } from './tillers'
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
  f32,
  input,
  buffer,
  sampler,
} from '@everlight/rendering'
import type { HostContext, HostModule, RenderWorld } from '@everlight/rendering/host'
import { extent as size, type Land } from './land'
import { common, sky, composeSky, develop, occluder, hills, landFunctions } from './air'
import { tissueSide, tissueLevels } from './tissue'
import { tipPasses, visibleTips } from './gaps'
import { grass } from './growth'
import { surface, layerView } from './surfaces'
import { topology } from './topology'
import {
  poseLeaves,
  preparedBuds,
  leavesPerShoot,
  closeLeaves,
  shootCapacity,
  shootTopology,
} from './shoots'
import { grove } from './crowns'
import { structureSize, branchCount, foliageCount, timber, jointed, leaves, leafCasters } from './canopy'
import { horizonCapacity } from './horizon'
import { capacity } from './patches'
import { farSurface } from '@everlight/rendering/features'
import { cast, sunlight, reliefCaster, projection } from './sun'
import { bands as base, type Band } from './planting'
import { area, ribbons, sourceLayer, type RibbonBand } from './ribbons'

export const world: RenderWorld = {
  id: 'wilderness',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const levels = tissueLevels
export const atlasSizes = {
  herbs: 2048,
  trees: 3456,
  tilted: 3072,
  bark: 1024,
  barkNormal: 1024,
  twigs: 2048,
  tissue: tissueSide,
  cuticle: 2048,
  veins: 2048,
  ground: 1024,
  litter: 1024,
  aerialScan: 2048,
}
export type Assets = {
  land: Land
  skeleton: Float32Array
  stems: Float32Array
  patterns: Float32Array
} & Record<keyof typeof atlasSizes, Uint8Array[]>
export type Weather = {
  sunlight: boolean
  optics: LensState
  eye: number[]
  facing: number[]
  heights: number[]
}
export function habitat(state: Weather, preload: (ctx: HostContext) => void): HostModule {
  return {
    id: 'wilderness',
    inputs: {
      'meadow.heights': () => state.heights,
      'meadow.skyRevision': () => state.optics.generation,
      'meadow.sampleSky': () => state.optics.cache,
      'meadow.sunlight': () => Number(state.sunlight),
      'meadow.stationary': () => state.optics.fixed,
      'meadow.eye': () => state.eye,
      'meadow.facing': () => state.facing,
    },
    operations: { 'meadow.preload': preload },
  }
}
export function preload(assets: Assets) {
  return (ctx: HostContext) => {
    for (const [id, data] of Object.entries(topology)) ctx.writeBuffer(id, 0, data)
    ctx.writeBuffer('patterns', 0, assets.patterns)
    ctx.writeBuffer('skeleton', 0, assets.skeleton)
    ctx.writeBuffer('stems', 0, assets.stems)
    ctx.writeTexture('surveyMap', { x: 0, y: 0, width: size, height: size }, assets.land.data)
    for (const atlas of Object.keys(atlasSizes) as (keyof typeof atlasSizes)[]) {
      assets[atlas].forEach((data, mip) => {
        const side = atlasSizes[atlas] >> mip
        ctx.writeTexture(atlas, { x: 0, y: 0, width: side, height: side, mip }, data)
      })
    }
  }
}
function patchDraw(b: RibbonBand, shadow = false) {
  const indices = b.id === 'forbs' ? 'forbsIndices' : undefined
  const instances = input('meadow.' + b.id + (shadow ? '.casters' : ''))
  if (b.id === 'filaments')
    return {
      topology: 'triangles' as const,
      draw: { kind: 'vertices' as const, count: b.vertices * area, instances },
    }
  return indices
    ? {
        topology: 'triangles' as const,
        indices,
        draw: { kind: 'indexed' as const, count: topology[indices].length, instances },
      }
    : {
        topology: 'triangle-strip' as const,
        draw: { kind: 'vertices' as const, count: b.vertices, instances },
      }
}
export function grassland(
  count: number,
  coverage: readonly Band[] = base,
  showLayers = false,
  compute = false,
) {
  // Draw the opaque and cutout foreground before testing millions of far tips.
  const bands = ribbons(coverage).sort(
    (a, b) => Number(a.id === 'filaments') - Number(b.id === 'filaments'),
  )
  const screened = compute ? bands.find((b) => b.id === 'filaments') : undefined
  const once = lifetime.external()
  const geometry = [
    'solid',
    'trunks',
    'joints',
    'shoots',
    'leafage',
    'wood',
    'tillers',
    ...bands.map((b) => b.id),
    ...(screened ? ['screened'] : []),
    'relief',
    'sky',
  ]
  const stages = [
    'floor',
    'trunks',
    'joints',
    'shoots',
    'leafage',
    'tillers',
    ...bands.filter((b) => b.from === 0).map((b) => b.id),
  ]
  const cover = (id: string) =>
    id === 'mulch' ||
    id === 'detail' ||
    id === 'blades' ||
    id === 'ears' ||
    id === 'spikes' ||
    id === 'filaments' ||
    id === 'forbs'
      ? undefined
      : 'herbs'
  const drawing = (stage: string, atlas?: string, shadow = false, target = stage) => ({
    uniforms: {
      heights: vec4f(input('meadow.heights')),
      eye: vec4f(input('meadow.eye')),
      facing: vec4f(input('meadow.facing')),
    },
    reads: [
      read('surveyMap'),
      ...(stage === 'wood' ? [read('stems'), read('woodCells'), read('tilted')] : []),
      ...(bands.some((b) => b.id === stage && b.from > 0) ? [read('ground'), read('aerialScan')] : []),
      ...(stage === 'relief' ? [read('ground'), read('litter'), read('aerialScan')] : []),
      ...(!shadow && stage !== 'wood' ? [read('sunMap', { compare: true })] : []),
      ...(stage === 'shoots'
        ? [read('skeleton'), ...(compute ? [read('leafStock', { as: 'cached' })] : [])]
        : []),
      ...(stage === 'tillers' ? [read('patterns'), read('nearClumps', { as: 'clusters' })] : []),
      ...(stage === 'trunks' || stage === 'joints'
        ? [read('skeleton'), read('bark'), read('barkNormal')]
        : []),
      ...(!shadow && (stage === 'shoots' || stage === 'detail' || stage === 'tillers')
        ? [read('tissue'), read('veins')]
        : []),
      ...(stage === 'shoots' || (!shadow && (stage === 'detail' || stage === 'tillers'))
        ? [read('cuticle')]
        : []),
      ...(stage === 'leafage' ? [read('skeleton'), read('twigs')] : []),
      ...(bands.some((b) => b.id === stage) ? [read(stage + 'Cells', { as: 'clusters' })] : []),
      ...(atlas ? [read(atlas, { as: 'foliage' })] : []),
    ],
    writes: shadow ? [] : [write('exposure', { stage: target, mode: 'modify' })],
    samplers: {
      ...(!shadow && stage !== 'wood' ? { pcf: sampler({ compare: 'greater-equal' }) } : {}),
      tiled: sampler({ address: 'repeat', filter: 'linear' }),
      ...(stage === 'shoots' || (!shadow && (stage === 'detail' || stage === 'tillers'))
        ? { veinFilter: sampler({ filter: 'linear', mip: 'linear' }) }
        : {}),
      ...(atlas ? { linearAtlas: sampler({ filter: 'linear', mip: 'linear' }) } : {}),
    },
    depth: { resource: shadow ? 'sunMap' : 'depth', stage: target },
    cull: 'none' as const,
  })
  const boughs = (shadow: boolean) =>
    pass.raster(shadow ? 'cast.joints' : 'joints', {
      ...drawing('joints', undefined, shadow),
      when: input(shadow ? 'meadow.hasBoughs' : 'meadow.hasVisibleBoughs'),
      vertices: [
        {
          buffer: 'nearBoughs',
          step: 'instance',
          attributes: [
            { field: 'placement', location: 0 },
            { field: 'joints', location: 1 },
          ],
        },
      ],
      indices: 'jointIndices',
      draw: {
        kind: 'indexed',
        count: topology.jointIndices.length,
        instances: input(shadow ? 'meadow.boughs' : 'meadow.visibleBoughs'),
      },
      program:
        common +
        landFunctions +
        (shadow ? cast(jointed, 'trunks') : surface('trunks') + sunlight + jointed),
    })
  const sheaf = (shadow: boolean) =>
    pass.raster(shadow ? 'cast.tillers' : 'tillers', {
      ...drawing('tillers', undefined, shadow),
      when: input('meadow.hasClumps'),
      indices: 'tillerIndices',
      draw: { kind: 'indexed', count: topology.tillerIndices.length, instances: input('meadow.clumps') },
      program:
        farSurface.farSurfaceShader('wgsl') +
        common +
        landFunctions +
        (shadow
          ? cast(grass(base[3], true, true), 'tillers')
          : surface('tufts') + sunlight + grass(base[3], false, true)),
    })
  const buds = (shadow: boolean) =>
    pass.raster(shadow ? 'cast.shoots' : 'shoots', {
      ...drawing('shoots', undefined, shadow),
      when: input(shadow ? 'meadow.hasBuds' : 'meadow.hasVisibleBuds'),
      vertices: [
        {
          buffer: 'nearShoots',
          step: 'instance',
          attributes: [
            { field: 'placement', location: 0 },
            { field: 'bud', location: 1 },
          ],
        },
      ],
      indices: 'shootIndices',
      draw: {
        kind: 'indexed',
        count: shootTopology.length,
        instances: input(shadow ? 'meadow.buds' : 'meadow.visibleBuds'),
      },
      program:
        common +
        landFunctions +
        (shadow
          ? cast(closeLeaves(compute), 'shoots')
          : surface('shoots') + sunlight + closeLeaves(compute)),
    })
  const compacted = (b: RibbonBand) => {
    const options = drawing(b.id, undefined, false, 'screened')
    return [
      ...tipPasses(b),
      pass.raster('screened', {
        ...options,
        when: input('meadow.screen'),
        reads: [...options.reads, read('tipDraw'), read('tipIds', { as: 'ids' })],
        draw: { kind: 'indirectVertices', args: 'tipDraw', count: 1 },
        program:
          surface(sourceLayer(b.id)) +
          farSurface.farSurfaceShader('wgsl') +
          common +
          landFunctions +
          sunlight +
          visibleTips(b),
      }),
    ]
  }
  return render.define(
    'vastWilderness',
    feature(
      'biome',
      {
        category: 'terrain',
        description: 'A periodic watershed and forest survey with a shared understorey.',
      },
      ...bands.map((b) =>
        buffer(b.id + 'Cells', {
          struct: 'Root' + b.id,
          fields: { origin: 'vec4f' },
          usage: ['storage'],
          count: capacity(b) * (b.id === 'forbs' ? area : 1),
          lifetime: once,
        }),
      ),
      buffer('woodCells', {
        struct: 'Woods',
        fields: { span: 'vec4f' },
        usage: ['storage'],
        count: horizonCapacity,
        lifetime: once,
      }),
      ...['treesClose', 'treesSun'].map((id) =>
        buffer(id, {
          struct: 'NearbyTree',
          fields: { placement: 'vec4f' },
          usage: ['vertex'],
          count: 1024,
          lifetime: once,
        }),
      ),
      buffer('nearBoughs', {
        struct: 'Bough',
        fields: { placement: 'vec4f', joints: 'vec4f' },
        usage: ['vertex'],
        count: jointCapacity,
        lifetime: once,
      }),
      buffer('nearShoots', {
        struct: 'Shoot',
        fields: { placement: 'vec4f', bud: 'vec4f' },
        usage: compute ? ['vertex', 'storage'] : ['vertex'],
        count: shootCapacity,
        lifetime: once,
      }),
      ...Object.entries(topology).map(([id, indices]) =>
        buffer(id, {
          struct: 'Index' + id,
          fields: { vertex: 'u32' },
          usage: ['index'],
          count: indices.length,
          lifetime: once,
        }),
      ),
      buffer('patterns', {
        struct: 'Tiller',
        fields: { start: 'vec4f', end: 'vec4f', hue: 'vec4f' },
        usage: ['storage'],
        count: clumpTemplate,
        lifetime: once,
      }),
      buffer('nearClumps', {
        struct: 'TuftRoot',
        fields: { origin: 'vec4f' },
        usage: ['storage'],
        count: clumpCapacity,
        lifetime: once,
      }),
      buffer('skeleton', {
        struct: 'Branch',
        fields: { low: 'vec4f', high: 'vec4f' },
        usage: ['storage'],
        count: structureSize,
        lifetime: once,
      }),
      pass.host('clipCells', {
        operation: 'meadow.select',
        writes: [
          write('nearClumps', { mode: 'modify' }),
          write('woodCells', { mode: 'modify' }),
          write('treesClose', { mode: 'modify' }),
          write('nearBoughs', { mode: 'modify' }),
          write('nearShoots', { mode: 'modify' }),
          write('treesSun', { mode: 'modify' }),
          ...bands.map((b) => write(b.id + 'Cells', { mode: 'modify' })),
        ],
      }),
      cycle('planting', { update: update.once() }),
      texture('surveyMap', { size: extent.fixed(size, size), format: 'rgba16float', lifetime: once }),
      ...Object.entries(atlasSizes).map(([id, side]) =>
        texture(id, {
          size: extent.fixed(side, side),
          format: 'rgba8unorm',
          mips: levels,
          lifetime: once,
        }),
      ),
      buffer('stems', {
        struct: 'Specimen',
        fields: { placement: 'vec4f' },
        usage: ['storage'],
        count,
        lifetime: once,
      }),
      pass.host('sow', {
        operation: 'meadow.preload',
        cycle: 'planting',
        writes: [
          'surveyMap',
          ...Object.keys(atlasSizes),
          'patterns',
          'stems',
          'skeleton',
          ...Object.keys(topology),
        ].map((id) => write(id)),
      }),
    ),
    feature(
      'range',
      {
        category: 'environment',
        description: 'Sunlit hills and woodlands, with a common reversed depth buffer for every blade.',
      },
      texture('sunMap', {
        format: 'depth32float',
        size: extent.fixed(2048, 2048),
        stages,
        depthChain: { stages, initial: 0 },
      }),
      pass.raster('occludeTerrain', {
        ...drawing('floor', undefined, true),
        indices: 'shadowIndices',
        draw: { kind: 'indexed', count: topology.shadowIndices.length },
        program: common + landFunctions + reliefCaster,
      }),
      ...(
        [
          ['trunks', branchCount, timber],
          ['leafage', foliageCount, leafCasters],
        ] as const
      ).map(([id, n, code]) =>
        pass.raster('cast.' + id, {
          ...drawing(id, undefined, true),
          when: input('meadow.hasCasters'),
          vertices: [
            {
              buffer: 'treesSun',
              step: 'instance',
              attributes: [{ field: 'placement', location: 0 }],
            },
          ],
          indices: id + 'Indices',
          draw: { kind: 'indexed', count: n, instances: input('meadow.castingTrees') },
          program: common + landFunctions + cast(code, id),
        }),
      ),
      ...(compute
        ? [
            buffer('leafStock', {
              struct: 'LeafPose',
              fields: { node: 'vec4f', aim: 'vec4f', edge: 'vec4f', curve: 'vec4f' },
              count: preparedBuds * leavesPerShoot,
              lifetime: lifetime.frame(),
            }),
            pass.compute('poseLeaves', {
              when: input('meadow.hasBuds'),
              reads: [read('skeleton'), read('nearShoots', { as: 'shootList' })],
              writes: [write('leafStock', { as: 'cached' })],
              uniforms: { eye: vec4f(input('meadow.eye')), facing: vec4f(input('meadow.facing')) },
              workgroups: [input('meadow.prepareBuds'), 1, 1],
              program: poseLeaves,
            }),
          ]
        : []),
      boughs(true),
      buds(true),
      sheaf(true),
      ...bands.flatMap((b) =>
        b.from === 0
          ? [
              pass.raster('cast.' + b.id, {
                ...drawing(b.id, cover(b.id), true),
                when: input('meadow.' + b.id + '.casts'),
                ...patchDraw(b, true),
                program:
                  farSurface.farSurfaceShader('wgsl') +
                  common +
                  landFunctions +
                  cast(grass(b, true), b.id === 'filaments' ? b.id : sourceLayer(b.id)),
              }),
            ]
          : [],
      ),
      texture('exposure', { size: extent.output(), format: 'rgba8unorm', stages: geometry }),
      texture('depth', {
        size: extent.output(),
        format: 'depth32float',
        stages: geometry,
        depthChain: { stages: geometry, initial: 0 },
      }),
      // This first draw initializes the two attachments even above the cloudless horizon.
      // Both terrain draws use the same position program, mesh and camera.
      pass.raster('ground.solid', {
        uniforms: { eye: vec4f(input('meadow.eye')), facing: vec4f(input('meadow.facing')) },
        reads: [read('surveyMap')],
        samplers: { tiled: sampler({ address: 'repeat', filter: 'linear' }) },
        writes: [write('exposure', { stage: 'solid' })],
        depth: { resource: 'depth', stage: 'solid' },
        cull: 'none',
        indices: 'reliefIndices',
        draw: { kind: 'indexed', count: topology.reliefIndices.length },
        program: common + landFunctions + occluder,
      }),
      ...(
        [
          ['trunks', branchCount, timber],
          ['leafage', foliageCount, leaves],
        ] as const
      ).map(([id, n, code]) =>
        pass.raster(id, {
          ...drawing(id),
          when: input('meadow.hasTrees'),
          vertices: [
            {
              buffer: 'treesClose',
              step: 'instance',
              attributes: [{ field: 'placement', location: 0 }],
            },
          ],
          indices: id + 'Indices',
          draw: { kind: 'indexed', count: n, instances: input('meadow.stands') },
          program: surface(id) + common + landFunctions + sunlight + code,
        }),
      ),
      boughs(false),
      buds(false),
      sheaf(false),
      pass.raster('crowns', {
        ...drawing('wood', 'trees'),
        when: input('meadow.hasHorizon'),
        topology: 'triangle-strip',
        draw: { kind: 'vertices', count: 4, instances: input('meadow.horizon') },
        program: surface('wood') + common + landFunctions + grove,
      }),
      ...bands.map((b) =>
        pass.raster(b.id, {
          when: input(b === screened ? 'meadow.direct' : 'meadow.' + b.id + '.active'),
          ...drawing(b.id, cover(b.id)),
          ...patchDraw(b),
          program:
            surface(sourceLayer(b.id)) +
            farSurface.farSurfaceShader('wgsl') +
            common +
            landFunctions +
            sunlight +
            grass(b),
        }),
      ),
      ...(screened ? compacted(screened) : []),
      pass.raster('landform', {
        ...drawing('relief'),
        indices: 'reliefIndices',
        draw: { kind: 'indexed', count: topology.reliefIndices.length },
        program: surface('relief') + common + landFunctions + sunlight + hills,
      }),
      cycle('sky.direction', { update: update.onChange('meadow.skyRevision') }),
      texture('daylight', {
        format: 'rgba8unorm',
        size: extent.output(),
        lifetime: lifetime.persistent('view'),
      }),
      pass.raster('illumination', {
        cycle: 'sky.direction',
        writes: [write('daylight')],
        draw: { kind: 'vertices', count: 3 },
        cull: 'none',
        program: surface('sky') + common + sky,
      }),
      pass.raster('atmosphere', {
        reads: [read('daylight')],
        uniforms: { cached: f32(input('meadow.sampleSky')) },
        writes: [write('exposure', { stage: 'sky', mode: 'modify' })],
        depth: { resource: 'depth', stage: 'sky' },
        draw: { kind: 'vertices', count: 3 },
        cull: 'none',
        program: surface('sky') + common + composeSky,
      }),
    ),
    feature(
      'lens',
      { category: 'post', description: 'Native pixel integration and present.' },
      texture('film', { format: 'rgba8unorm', size: extent.output(), lifetime: lifetime.history(1) }),
      pass.image('develop', {
        uniforms: {
          facing: vec4f(input('meadow.facing')),
          stationary: f32(input('meadow.stationary')),
          eye: vec4f(input('meadow.eye')),
          sunlight: f32(input('meadow.sunlight')),
        },
        reads: [
          ...(!showLayers ? [read('sunMap', { compare: true })] : []),
          read('exposure'),
          read('depth', { as: 'zBuffer' }),
          read('film', { as: 'history', previous: 1 }),
        ],
        writes: [write('film')],
        samplers: {
          glass: sampler({ filter: 'linear' }),
          ...(!showLayers ? { pcf: sampler({ compare: 'greater-equal' }) } : {}),
        },
        program: showLayers ? layerView : common + projection + develop,
      }),
      pass.present('screen', { from: 'film' }),
    ),
  )
}
