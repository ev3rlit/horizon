/** Copies and readbacks of single mips and layers, and a clear under a pass that writes only a part
 * of its target. The results are small textures whose texels a test can compute. */
import type { HostModule, RenderScene } from '../../src/host'
import {
  extent,
  feature,
  implementation,
  input,
  lifetime,
  pass,
  read,
  render,
  texture,
  vec4f,
  write,
} from '../../src/index'

const kernel = (value: string) => `fn kernel(id: vec3u) -> Out { return Out(${value}); }`
const format = 'rgba32float'
const frame = lifetime.frame()
const copies = feature(
  'copies',
  { category: 'debug', description: 'Copies between mips and layers.' },
  texture('copies.source', { format, size: extent.fixed(8, 8), mips: 2, lifetime: frame }),
  texture('copies.small', { format, size: extent.fixed(4, 4), lifetime: frame }),
  texture('copies.stack', {
    format,
    size: extent.fixed(8, 8, 3),
    shape: '2d-array',
    mips: 2,
    stages: ['fill', 'copy'],
    lifetime: frame,
  }),
  texture('copies.back', { format, size: extent.fixed(4, 4), lifetime: frame }),
  texture('copies.whole', { format, size: extent.fixed(8, 8), mips: 2, lifetime: frame }),
  texture('copies.seen', { format, size: extent.fixed(1, 1), lifetime: frame }),
  ...[0, 1].map((mip) =>
    pass.image(`copies.source${mip}`, {
      writes: [write('copies.source', { as: 'value', mip })],
      program: kernel(`vec4f(vec2f(id.xy), ${mip}.0, 7.0)`),
    }),
  ),
  // Mip 1 of the source, which is as large as mip 0 of the target.
  pass.copy('copies.down', {
    from: 'copies.source',
    to: 'copies.small',
    reads: [read('copies.source', { mip: 1 })],
  }),
  pass.image('copies.fill', {
    writes: [write('copies.stack', { as: 'value', stage: 'fill', mip: 1 })],
    program: kernel('vec4f(f32(id.z) + 20.0)'),
  }),
  // One layer of mip 1 of an array. The other layers keep what they hold.
  pass.copy('copies.layer', {
    from: 'copies.small',
    to: 'copies.stack',
    writes: [write('copies.stack', { stage: 'copy', mode: 'modify', mip: 1, layer: 2 })],
  }),
  pass.copy('copies.back', {
    from: 'copies.stack',
    to: 'copies.back',
    reads: [read('copies.stack', { mip: 1, layer: 2 })],
    effect: true,
  }),
  pass.copy('copies.whole', { from: 'copies.source', to: 'copies.whole', effect: true }),
  pass.readback('copies.read', {
    from: 'copies.stack',
    to: 'copies.read',
    reads: [read('copies.stack', { mip: 1, layer: 2 })],
  }),
  pass.image('copies.seen', {
    writes: [write('copies.seen', { as: 'value' })],
    uniforms: { seen: vec4f(input('copies.seen')) },
    program: kernel('u.seen'),
    effect: true,
  }),
)

const target = write('part.color', { as: 'color', clear: [0.25, 0.5, 0.75, 1] })
/** Writes the left half of a texture, whichever way the device can. */
const part = feature(
  'part',
  { category: 'debug', description: 'Writes one half and leaves the other one as it was cleared.' },
  texture('part.color', { format, size: extent.fixed(8, 8), lifetime: frame }),
  implementation(
    'compute',
    { needs: ['compute', 'storageWrite'] },
    pass.compute('part.write', {
      writes: [target],
      workgroups: [1, 1, 1],
      effect: true,
      program: `
        @compute @workgroup_size(4, 8)
        fn main(@builtin(global_invocation_id) id: vec3u) {
          textureStore(color, vec2i(id.xy), vec4f(2.0));
        }
      `,
    }),
  ),
  implementation(
    'draw',
    {},
    pass.raster('part.write', {
      writes: [target],
      effect: true,
      program: `
        @fragment fn fragment(in: Screen) -> Out {
          if (in.position.x >= 4.0) { discard; }
          return Out(vec4f(2.0));
        }
      `,
    }),
  ),
)
const host: HostModule = {
  id: 'copies',
  inputs: {
    // The texel at 3, 1.
    'copies.seen': ({ readback }) => {
      const { pixels } = readback('copies.read') ?? {}
      return pixels ? (pixels.data.slice(7 * 4, 8 * 4) as Float32Array) : [-1, -1, -1, -1]
    },
  },
}
export default {
  document: render.define('copies', copies, part),
  world: {
    id: 'empty',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [64, 64],
  modules: [host],
} satisfies RenderScene
