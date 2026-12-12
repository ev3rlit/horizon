import type { World } from './world.js'
import { generate } from './architecture.js'
import { terrainMesh, noiseTile } from './terrain.js'

export function compile(world: World, cells = world.render.terrainCells) {
  return {
    terrain: terrainMesh(world, cells),
    sections: generate(world.architecture.features, world.seed),
    noise: noiseTile(world.seed),
  }
}
export type Geometry = ReturnType<typeof compile>
