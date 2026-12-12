import type {World} from './world'
import {generate} from './architecture'
import {terrainMesh,noiseTile} from './terrain'

export function compile(world:World){
 return {terrain:terrainMesh(world),sections:generate(world.architecture.features,world.seed),noise:noiseTile(world.seed)}
}
export type Geometry=ReturnType<typeof compile>
