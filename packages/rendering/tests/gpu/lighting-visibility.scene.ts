import { ambientOcclusion, geometry } from '../../src/features'
import { boxMesh, sceneHost, type RenderScene } from '../../src/host'
import { extent, feature, module, pass, texture, wgsl, write } from '../../src/index'
import { lit } from './lighting.world'

// The cloud is on the right of the origin. The two samples of the shared illumination
// function differ only by the contact term, which is present at a surface but not in air.
const probe = feature(
  'test.visibility',
  { category: 'debug', description: 'Sunlight on a surface and in air under a cloud.' },
  module('test.cloud', {
    fills: 'cloud.transmittance',
    description: 'A cloud covering the right half of the scene.',
    code: wgsl`
      fn cloud_transmittance(p: vec3f) -> f32 { return select(1.0, 0.25, p.x > 0.0); }
    `,
  }),
  texture('test.incident', { format: 'rgba16float', size: extent.fixed(2, 1) }),
  pass.image('test.incident', {
    effect: true,
    writes: [write('test.incident', { as: 'incident' })],
    program: {
      uses: ['sun.incident'],
      code: wgsl`
      fn kernel(id: vec3u) -> Out {
        let p = vec3f(f32(id.x) - 0.5, 0.0, -4.0);
        let surface = sun_incident(p, 0.5 * 0.8);
        let air = sun_incident(p, 0.5);
        return Out(vec4f(surface.r, air.r, 0.0, 1.0));
      }
    `,
    },
  }),
)

// The flat front face lies 4 m from the camera. The right box protrudes 30 cm,
// covering half of a neighbourhood near the seam at x = 64. The top row sees sky.
export default {
  document: lit(
    'lighting.visibility',
    geometry({ occlusion: false }),
    ambientOcclusion({ radiusM: 1, biasM: 0.01, samples: 32 }),
    probe,
  ),
  world: {
    id: 'ledge',
    revision: 1,
    environment: {},
    textures: [],
    meshes: [boxMesh('box')],
    surfaces: [{ id: 'matte', program: 'standard', roughness: 1 }],
    instances: [
      { id: 'wall', mesh: 'box', surface: 'matte', position: [0, 0, -4.25], scale: [6, 3, 0.5] },
      { id: 'ledge', mesh: 'box', surface: 'matte', position: [1.5, 0, -3.85], scale: [3, 3, 0.3] },
    ],
    lights: [
      { kind: 'directional', id: 'sun', color: [1, 1, 1], illuminance: 100, direction: [0, 0, -1] },
    ],
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: Math.PI / 3, near: 0.1 },
  size: [128, 64],
  modules: [sceneHost()],
} satisfies RenderScene
