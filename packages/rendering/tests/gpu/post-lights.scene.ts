/** Very bright small lamps that can be seen themselves, at night. */
import { autoExposure, bloom, clusteredLights, standardMaterial, toneMapping } from '../../src/features'
import { remove, render } from '../../src/index'
import { sceneHost, type RenderScene, type RenderWorld, type Surface } from '../../src/host'
import { lampCamera, lampWorld } from './lighting-lamps.world'
import { lit } from './lighting.world'

const world = lampWorld()
const globes = world.lights.flatMap((light) =>
  light.kind === 'point' && light.radius ? [{ ...light, radius: light.radius }] : [],
)
/** Shows each globe with the luminance that belongs to its candela. */
export const globeWorld: RenderWorld = {
  ...world,
  id: 'globes',
  surfaces: [
    ...world.surfaces,
    ...globes.map(({ id, color, candela, radius }): Surface => ({
      id,
      program: 'glowing',
      baseColor: [0, 0, 0, 1],
      emissive: color.map((v) => (v * candela) / (Math.PI * radius ** 2)) as [number, number, number],
    })),
  ],
  instances: [
    ...world.instances,
    ...globes.map(({ id, position, radius }) => ({
      id,
      mesh: 'ball',
      surface: id,
      position,
      scale: radius,
    })),
  ],
}
export default {
  document: render.define(
    'post.lights',
    lit(
      'lit',
      clusteredLights({ lights: 512 }),
      autoExposure({ minimum: -2, maximum: 16 }),
      bloom(),
      toneMapping(),
      standardMaterial('glowing', { emissive: true }),
    ),
    remove('toneMapping.simple', 'feature'),
  ),
  world: globeWorld,
  camera: lampCamera,
  size: [1280, 720],
  modules: [sceneHost()],
} satisfies RenderScene
