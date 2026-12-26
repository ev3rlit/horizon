import { boxMesh, type Instance, type RenderWorld, type Surface, type Vec3 } from '../../src/host'

/** A room without its wall towards +z, in the order -x, +x, -y, +y, -z. */
export const least: Vec3 = [-4, 0, -3]
export const most: Vec3 = [4, 4, 3]
export const probeAt: Vec3 = [1, 1.6, 0.5]
/** cd/m^2 that the walls give off. */
export const glow: readonly Vec3[] = [
  [900, 100, 80],
  [80, 700, 120],
  [200, 200, 220],
  [1000, 1000, 1000],
  [60, 120, 800],
]
const thick = 0.2
export const walls = (surfaces: readonly string[]): Instance[] =>
  surfaces.map((surface, i) => {
    const axis = i >> 1
    const position = [0, 1, 2].map((k) => (least[k] + most[k]) / 2)
    position[axis] = i % 2 ? most[axis] + thick / 2 : least[axis] - thick / 2
    const scale = [0, 1, 2].map((k) => (k === axis ? thick : most[k] - least[k] + 2 * thick))
    return {
      id: `wall ${i}`,
      mesh: 'box',
      surface,
      position: position as unknown as Vec3,
      scale: scale as unknown as Vec3,
    }
  })
export const roomWorld = (
  surfaces: readonly Surface[],
  instances: readonly Instance[],
): RenderWorld => ({
  id: 'room',
  revision: 1,
  meshes: [boxMesh('box', 1)],
  textures: [],
  surfaces,
  instances,
  lights: [],
  probes: [{ id: 'middle', position: probeAt, minimum: least, maximum: most, fade: 0.5 }],
  environment: {},
})
