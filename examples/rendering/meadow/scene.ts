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
import type { HostModule, RenderWorld } from '@everlight/rendering/host'
import { extent as size, type Land } from './land'
import { common, sky, develop, hills, landFunctions } from './air'
import { grove, grass } from './growth'
import { structureSize, branchCount, foliageCount, timber, leaves } from './canopy'
import { capacity } from './patches'
import { farSurface } from '@everlight/rendering/features'
import { bands } from './planting'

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
const levels = 7
export const atlasSizes = { herbs: 2048, trees: 3072, bark: 1024, barkNormal: 1024, twigs: 2048 }
export type Assets = { land: Land; skeleton: Float32Array } & Record<
  keyof typeof atlasSizes,
  Uint8Array[]
>
export type Weather = { eye: number[]; facing: number[] }
export function habitat(assets: Assets, state: Weather): HostModule {
  return {
    id: 'wilderness',
    inputs: { 'meadow.eye': () => state.eye, 'meadow.facing': () => state.facing },
    operations: {
      'meadow.preload'(ctx) {
        ctx.writeBuffer('skeleton', 0, assets.skeleton)
        ctx.writeBuffer('stems', 0, assets.land.trees)
        ctx.writeTexture('surveyMap', { x: 0, y: 0, width: size, height: size }, assets.land.data)
        for (const atlas of Object.keys(atlasSizes) as (keyof typeof atlasSizes)[]) {
          assets[atlas].forEach((data, mip) => {
            const side = atlasSizes[atlas] >> mip
            ctx.writeTexture(atlas, { x: 0, y: 0, width: side, height: side, mip }, data)
          })
        }
      },
    },
  }
}
export function grassland(count: number) {
  const once = lifetime.external()
  const geometry = ['relief', 'trunks', 'leafage', 'wood', 'blades', 'tufts', 'bank', 'sward']
  const drawing = (stage: string, atlas?: string) => ({
    uniforms: { eye: vec4f(input('meadow.eye')), facing: vec4f(input('meadow.facing')) },
    reads: [
      read('surveyMap'),
      ...(stage === 'trunks' ? [read('skeleton'), read('bark'), read('barkNormal')] : []),
      ...(stage === 'leafage' ? [read('skeleton'), read('twigs')] : []),
      ...(bands.some((b) => b.id === stage) ? [read(stage + 'Cells', { as: 'clusters' })] : []),
      ...(atlas ? [read(atlas, { as: 'foliage' })] : []),
    ],
    writes: [write('exposure', { stage, mode: 'modify' })],
    samplers: {
      tiled: sampler({ address: 'repeat', filter: 'linear' }),
      ...(atlas ? { linearAtlas: sampler({ filter: 'linear', mip: 'linear' }) } : {}),
    },
    depth: { resource: 'depth', stage },
    cull: 'none' as const,
  })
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
          count: capacity(b),
          lifetime: once,
        }),
      ),
      buffer('treesClose', {
        struct: 'NearbyTree',
        fields: { placement: 'vec4f' },
        usage: ['vertex'],
        count: 1024,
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
          write('treesClose', { mode: 'modify' }),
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
        usage: ['vertex'],
        count,
        lifetime: once,
      }),
      pass.host('sow', {
        operation: 'meadow.preload',
        cycle: 'planting',
        writes: ['surveyMap', ...Object.keys(atlasSizes), 'stems', 'skeleton'].map((id) => write(id)),
      }),
    ),
    feature(
      'range',
      {
        category: 'environment',
        description: 'Sunlit hills and woodlands, with a common reversed depth buffer for every blade.',
      },
      texture('exposure', { size: extent.output(), format: 'rgba8unorm', stages: ['sky', ...geometry] }),
      texture('depth', {
        size: extent.output(),
        format: 'depth32float',
        stages: geometry,
        depthChain: { stages: geometry, initial: 0 },
      }),
      pass.image('atmosphere', { writes: [write('exposure', { stage: 'sky' })], program: common + sky }),
      pass.raster('landform', {
        ...drawing('relief'),
        draw: { kind: 'vertices', count: 384 * 384 * 6 },
        program: common + landFunctions + hills,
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
          draw: { kind: 'vertices', count: n, instances: input('meadow.stands') },
          program: common + landFunctions + code,
        }),
      ),
      pass.raster('crowns', {
        ...drawing('wood', 'trees'),
        vertices: [
          { buffer: 'stems', step: 'instance', attributes: [{ field: 'placement', location: 0 }] },
        ],
        topology: 'triangle-strip',
        draw: { kind: 'vertices', count: 4, instances: count },
        program: common + landFunctions + grove,
      }),
      ...bands.map((b) =>
        pass.raster(b.id, {
          when: input('meadow.' + b.id + '.active'),
          ...drawing(b.id, b.id === 'blades' ? undefined : 'herbs'),
          topology: 'triangle-strip',
          draw: { kind: 'vertices', count: b.vertices, instances: input('meadow.' + b.id) },
          program: farSurface.farSurfaceShader('wgsl') + common + landFunctions + grass(b),
        }),
      ),
    ),
    feature(
      'lens',
      { category: 'post', description: 'Native pixel integration and present.' },
      texture('film', { format: 'rgba8unorm', size: extent.output() }),
      pass.image('develop', {
        reads: [read('exposure')],
        writes: [write('film')],
        samplers: { glass: sampler({ filter: 'linear' }) },
        program: common + develop,
      }),
      pass.present('screen', { from: 'film' }),
    ),
  )
}
