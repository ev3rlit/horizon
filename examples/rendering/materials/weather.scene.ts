/** One composed surface under changing weather. The front row gets wetter to the right, the back
 * row gets more snow. Moss lies on rock, and water and snow lie on both. */
import { feature, module, wgsl } from '@everlight/rendering'
import {
  color,
  defineMaterial,
  field,
  layer,
  mask,
  point,
  shading,
  surface,
  type Surface,
} from '@everlight/rendering/material'
import {
  lookAt,
  planeMesh,
  sceneHost,
  sphereMesh,
  type RenderScene,
  type Vec3,
} from '@everlight/rendering/host'
import { moss } from '../../../libraries/materials/moss'
import { rock } from '../../../libraries/materials/rock'
import { studio } from './studio'

/** Every body shows the same place, so that only the weather differs. */
const at = point.object({ shared: true })

/** Moss on the level and hollow parts of a rock, thinning out in patches. */
const mossyRock: Surface = surface.layers(
  rock({ at }),
  layer(
    moss({ at }),
    mask.multiply(
      field.smooth(surface.facing(surface.below()), 0.45, 0.8),
      mask.noise({ at, size: 0.5, octaves: 4, share: 0.6, softness: 0.5, seed: 31 }),
    ),
    { rise: 0.004, follow: 0.35 },
  ),
)
const snow: Surface = surface.of({
  color: color.hex('#eef2f6'),
  roughness: 0.8,
  relief: field.remap(field.fbm({ at, size: 0.12, octaves: 5, seed: 71 }), [-1, 1]),
  depth: 0.01,
  shading: shading.subsurface(0.6),
})
/** The weather decides how much of each there is, not the material. */
const outside = surface.settle(
  surface.wet(mossyRock, mask.slot('environment.wetness')),
  snow,
  mask.slot('environment.snow'),
  { rise: 0.01 },
)

const weather = feature(
  'example.weather',
  { category: 'environment', description: 'Wetness and snow that grow from left to right.' },
  ...(['wetness', 'snow'] as const).map((what) =>
    module(`example.${what}`, {
      description: `Grows from 0 at the left to 1 at the right in the ${what === 'snow' ? 'back' : 'front'} row.`,
      fills: `environment.${what}`,
      code: wgsl`
        fn environment_${what}(p: vec3f) -> f32 {
          let world = view.origin + p;
          let row = step(${what === 'snow' ? 'world.z, -0.3' : '-0.3, world.z'});
          return row * saturate(round((world.x + 2.4) / 1.2) / 4.0);
        }
      `,
    }),
  ),
)

const places = [0, 1, 2, 3, 4].map((i) => (i - 2) * 1.2)
const eye: Vec3 = [0, 2.7, 5.4]
export default {
  document: studio('materials.weather', defineMaterial('outside', outside), weather),
  world: {
    id: 'materials weather',
    revision: 1,
    meshes: [
      sphereMesh('ball', { radius: 0.42, segments: 128 }),
      planeMesh('patch', { width: 1.16, depth: 1.3 }),
    ],
    textures: [],
    surfaces: [{ id: 'outside', program: 'outside' }],
    instances: places.flatMap((x, i) =>
      [0.45, -1.05].flatMap((z, row) => [
        { id: `patch ${row} ${i}`, mesh: 'patch', surface: 'outside', position: [x, 0, z] as Vec3 },
        {
          id: `ball ${row} ${i}`,
          mesh: 'ball',
          surface: 'outside',
          position: [x, 0.3, z - 0.1] as Vec3,
        },
      ]),
    ),
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        direction: [0.6, -0.6, -0.35],
        color: [1, 0.97, 0.92],
        illuminance: 6e4,
      },
    ],
    environment: {},
  },
  camera: {
    position: eye,
    rotation: lookAt(eye, [0, 0.1, -0.3]),
    fov: 0.55,
    near: 0.1,
    aperture: 11,
    shutter: 1 / 125,
    iso: 100,
  },
  size: [1920, 1000],
  modules: [sceneHost()],
} satisfies RenderScene
