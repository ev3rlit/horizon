/** The spheres with lamps, shaded once by the deferred passes and once by the forward module. */
import { feature, pass, read, texture, wgsl, write } from '../../src/index'
import type { RenderScene } from '../../src/host'
import base from './lighting-spheres.scene'
import { lit, sphereWorld, testSky } from './lighting.world'

const forward = feature(
  'test.forward',
  { category: 'debug', description: 'Lights the pixels of the G-buffer with the forward module.' },
  texture('test.forward', { format: 'rgba32float' }),
  pass.image('test.forward', {
    effect: true,
    reads: [read('scene.depth', { as: 'depth' })],
    writes: [write('test.forward', { as: 'light' })],
    program: {
      uses: ['frame.position', 'gbuffer.surface', 'lighting.forward'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let d = textureLoad(depth, vec2i(id.xy), 0);
          if (d == 0.0) { return Out(vec4f(0.0)); }
          let p = frame_position((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy), d);
          return Out(vec4f(forward_light(gbuffer_load(vec2i(id.xy)), p, -normalize(p)), 1.0));
        }
      `,
    },
  }),
)
const world = sphereWorld()
const lamp = { color: [1, 0.9, 0.7], candela: 60000, range: 12 } as const
export default {
  ...base,
  document: lit('lighting.frame', testSky, forward),
  world: {
    ...world,
    lights: [
      ...world.lights,
      { ...lamp, kind: 'point', id: 'bulb', position: [-3, 1, 2] },
      { ...lamp, kind: 'point', id: 'globe', position: [2, 2, 2], radius: 0.4 },
      {
        ...{ ...lamp, kind: 'rectangle', id: 'panel', position: [0, -1, 2.5], direction: [0, 0, -1] },
        ...{ right: [1, 0, 0], width: 2, height: 0.5 },
      },
    ],
  },
  size: [480, 270],
} satisfies RenderScene
