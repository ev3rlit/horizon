import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import { sceneData, sceneHost, type RenderScene } from '../../src/host'
import { feature, pass, render, write } from '../../src/index'
import { materialBake } from '@everlight/rendering/material'
import { castWall } from '../../../../examples/rendering/materials/recipes'
export const grid = { width: 64, height: 64, extentM: [1.15, 1.15] } as const
export const wall = castWall(7, 1)
export const bake = materialBake('wall', wall, { ...grid, mode: 'bake', retain: true })
export const filtered = materialBake('filtered', wall, {
  ...grid,
  mode: 'bake',
  samples: 4,
  retain: true,
  maxAttachments: 2,
})
const document = render.define(
  'material.test',
  sceneData({ textureSize: 4 }),
  frame(),
  surfaces(),
  bake.feature,
  filtered.feature,
  feature(
    'display',
    { category: 'debug', description: 'Display restored material.' },
    pass.image('display.color', {
      writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
      program: {
        uses: bake.surface.uses,
        code: `
 fn kernel(id: vec3u) -> Out {
  let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
  let input = SurfaceInput(vec3f(0.0),vec3f(0.0,0.0,1.0),vec4f(1.0,0.0,0.0,1.0),uv,vec4f(1.0),0u,0u,true,vec2f(0.0),vec2f(0.0),1.0);
  let m = ${bake.surface.code};
  return Out(vec4f(m.color, m.roughness));
 }`,
      },
    }),
  ),
  simpleToneMap(),
  present(),
)
export default {
  document,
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
  modules: [sceneHost()],
} satisfies RenderScene
