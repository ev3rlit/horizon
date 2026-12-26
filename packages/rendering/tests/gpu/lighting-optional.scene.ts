/** White dielectric on the left and white metal on the right, with every optional texture of the
 * lighting made up. Four kinds of columns and two kinds of rows repeat over the picture. */
import type { RenderScene } from '../../src/host'
import { boxMesh, sceneHost } from '../../src/host'
import { feature, pass, texture, wgsl, write } from '../../src/index'
import { emptyWorld } from './lighting-numbers.scene'
import { lit } from './lighting.world'

const names = ['shadow', 'occlusion', 'indirect', 'reflection'] as const
const values = {
  shadow: 'vec4f(select(vec2f(0.0), select(vec2f(0.5), vec2f(1.0), kind == 0u), kind < 2u), 1.0, 1.0)',
  // Half in rgb says that no direction is known.
  occlusion: 'vec4f(vec3f(0.5), select(1.0, 0.0, (id.y & 1u) == 1u))',
  indirect: 'vec4f(vec3f(314.159265), known)',
  reflection: 'vec4f(vec3f(100.0), known)',
}
const made = feature(
  'test.optional',
  { category: 'debug', description: 'Fills the optional textures of the lighting with patterns.' },
  ...names.flatMap((name) => [
    texture(`lighting.${name}`, { format: 'rgba16float' }),
    pass.image(`test.${name}`, {
      writes: [write(`lighting.${name}`, { as: 'value' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let kind = id.x & 3u;
          let known = select(select(0.0, 1.0, kind == 2u), 0.5, kind == 3u);
          return Out(${values[name]});
        }
      `,
    }),
  ]),
)
const surface = { program: 'standard', baseColor: [1, 1, 1, 1], roughness: 1 } as const
const box = { mesh: 'box', scale: [2, 4, 1] } as const
export default {
  document: lit('lighting.optional', made),
  world: {
    ...emptyWorld,
    meshes: [boxMesh('box', 1)],
    surfaces: [
      { ...surface, id: 'paint', metallic: 0 },
      { ...surface, id: 'metal', metallic: 1 },
    ],
    instances: [
      { ...box, id: 'left', surface: 'paint', position: [-1, 0, -4] },
      { ...box, id: 'right', surface: 'metal', position: [1, 0, -4] },
    ],
    lights: [
      {
        ...{ kind: 'directional', id: 'sun', direction: [0, 0, -1], color: [1, 1, 1] },
        illuminance: 1000,
      },
    ],
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 0.5, near: 0.1 },
  size: [64, 64],
  modules: [sceneHost()],
} satisfies RenderScene
