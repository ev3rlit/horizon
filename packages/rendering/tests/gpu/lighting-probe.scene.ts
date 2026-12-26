/** Black walls that glow in five colours, and rays that ask the probe what they meet. */
import { lookAt, sceneHost, type RenderScene } from '../../src/host'
import { probeHost, reflectionProbes, standardMaterial } from '../../src/features'
import { extent, feature, pass, texture, wgsl, write } from '../../src/index'
import { glow, roomWorld, walls } from './lighting-room.world'
import { lit, testSky } from './lighting.world'

export const rays = 64
/** Places and directions, the same in the shader and in the test. */
export const rayCode = wgsl`
  let a = fract(vec3f(0.5) + f32(id.x) * vec3f(0.8191725, 0.6710436, 0.5497005));
  let b = fract(vec2f(0.5) + f32(id.x) * vec2f(0.7548777, 0.5698403));
`
const eye = [0, 1.5, 9] as const
export const asker = feature(
  'test.probes',
  { category: 'debug', description: 'Asks the probes for known rays.' },
  texture('test.rays', { format: 'rgba32float', size: extent.fixed(rays, 2) }),
  pass.image('test.rays', {
    effect: true,
    writes: [write('test.rays', { as: 'light' })],
    program: {
      uses: ['environment.probes', 'probe.irradiance'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          ${rayCode}
          let p = vec3f(-3.5, 0.5, -2.5) + a * vec3f(7.0, 3.0, 5.0)
            - vec3f(view.cell) * 1024.0 - view.origin;
          let z = 2.0 * b.x - 1.0;
          let r = sqrt(1.0 - z * z);
          let d = vec3f(r * cos(6.2831853 * b.y), z, r * sin(6.2831853 * b.y));
          if (id.y == 0u) { return Out(environment_probes(p, d, 0.0)); }
          return Out(probe_irradiance(p, d));
        }
      `,
    },
  }),
)
export default {
  document: lit(
    'lighting.probe',
    testSky,
    reflectionProbes({ count: 2, faces: 6, bounces: 1, size: 256 }),
    standardMaterial('glowing', { emissive: true }),
    asker,
  ),
  world: roomWorld(
    glow.map((emissive, i) => ({
      ...{ id: `glow ${i}`, program: 'glowing', baseColor: [0, 0, 0, 1], roughness: 1, metallic: 1 },
      emissive,
    })),
    walls(glow.map((_, i) => `glow ${i}`)),
  ),
  camera: { position: eye, rotation: lookAt(eye, [0, 1.5, 0]), fov: 0.8, near: 0.1 },
  size: [320, 180],
  modules: [sceneHost(), probeHost()],
} satisfies RenderScene
