import {
  buffer,
  extent,
  input,
  lifetime,
  pass,
  read,
  sampler,
  texture,
  uniformArray,
  vec3f,
  write,
} from '@everlight/rendering'
import type { HostContext } from '@everlight/rendering/host'
import { suit } from './outfit'
import common from './common.wgsl?raw'
import climate from './climate.wgsl?raw'
import mount from './mount.wgsl?raw'
import traveller from './traveller.wgsl?raw'
import sun from './sun.wgsl?raw'
import shadow from './shadow.wgsl?raw'
import visibility from './visibility.wgsl?raw'

const { indices, vertices, keys } = suit
export function dress(ctx: HostContext) {
  ctx.writeBuffer('suit', 0, vertices)
  ctx.writeBuffer('triangles', 0, indices)
}
const fields = { point: 'vec4f', axis: 'vec4f', dye: 'vec4f', weights: 'vec4f' } as const
export const centre = vec3f(input('cast.centre'))
const joints = uniformArray('mat4x4f', keys.length, input('cast.joints'))
const raster = {
  indices: 'triangles',
  vertices: [
    { buffer: 'suit', attributes: Object.keys(fields).map((field, location) => ({ location, field })) },
  ],
  draw: { kind: 'indexed', count: indices.length },
  cull: 'none',
  uniforms: { joints, centre },
  samplers: { tiled: sampler({ filter: 'linear', address: 'repeat' }) },
} as const

export const figure = [
  buffer('suit', {
    struct: 'SuitVertex',
    fields,
    count: vertices.length / 16,
    lifetime: lifetime.external(),
    usage: ['vertex'],
  }),
  buffer('triangles', {
    struct: 'SuitIndex',
    fields: { vertex: 'u32' },
    count: indices.length,
    lifetime: lifetime.external(),
    usage: ['index'],
  }),
  pass.host('dress', {
    operation: 'cast.dress',
    cycle: 'survey',
    writes: [write('suit'), write('triangles')],
  }),
  texture('silhouette', { format: 'rgba16float', size: extent.fixed(512, 512) }),
  texture('sunDepth', { format: 'depth32float', size: extent.fixed(512, 512) }),
  texture('figure', { format: 'rgba16float', size: extent.output() }),
  texture('figureDepth', { format: 'depth32float', size: extent.output() }),
  pass.raster('castShadow', {
    ...raster,
    reads: [read('pattern')],
    writes: [write('silhouette', { clear: [0, 0, 0, 0] })],
    depth: { resource: 'sunDepth', clear: 0 },
    program: common + climate + mount + sun + shadow,
  }),
  pass.raster('traveller', {
    ...raster,
    reads: [read('pattern'), read('silhouette')],
    writes: [write('figure', { clear: [0, 0, 0, 0] })],
    depth: { resource: 'figureDepth', clear: 0 },
    program: common + climate + mount + sun + visibility + traveller,
  }),
]
