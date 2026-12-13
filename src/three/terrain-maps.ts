import * as T from 'three/webgpu'
import { dot, texture, vec2, vec3 } from 'three/tsl'
import type { World } from '../engine/world'
import fluting from '../../assets/tundra/fluting.jpg?url'
import talus from '../../assets/tundra/talus.jpg?url'
import turf from '../../assets/tundra/turf.jpg?url'
import meadow from '../../assets/tundra/meadow.jpg?url'
import dust from '../../assets/tundra/dust.jpg?url'
import wall from '../../assets/tundra/wall.jpg?url'
import gravel from '../../assets/tundra/gravel.jpg?url'
import lava from '../../assets/tundra/lava.jpg?url'
import stone from '../../assets/tundra/stone.jpg?url'
import lichen from '../../assets/tundra/lichen.jpg?url'
import sandMap from '../../assets/tundra/sand.jpg?url'
import shingle from '../../assets/tundra/shingle.jpg?url'

type V3 = T.Node<'vec3'>

type Biome = NonNullable<World['terrain']['elevation']>['biome']

export function surfaces(coastal: boolean, biome: Biome) {
  const loader = new T.TextureLoader()
  const loads: Promise<void>[] = []
  function load(url: string) {
    let map!: T.Texture
    loads.push(
      new Promise<void>((resolve, reject) => {
        map = loader.load(
          url,
          () => resolve(),
          undefined,
          () => reject(new Error('표면 자료를 열 수 없습니다. ' + url)),
        )
        map.wrapS = map.wrapT = T.RepeatWrapping
        map.anisotropy = biome ? 2 : 4
        map.colorSpace = T.NoColorSpace
      }),
    )
    return map
  }
  const desert = biome === 'sandstone'
  const tiles = {
    talus: biome ? load(talus) : undefined,
    fluting: biome ? load(fluting) : undefined,
    stone: load(desert ? wall : stone),
    lichen: load(desert ? dust : biome ? meadow : lichen),
    lava: load(biome === 'grassland' ? turf : lava),
    sediment: load(biome ? gravel : coastal ? sandMap : shingle),
  }
  return {
    ...tiles,
    ready: Promise.all(loads).then(() => {}),
    dispose: () => Object.values(tiles).forEach((t) => t?.dispose()),
  }
}

// Each packed sample has a linear tangent-plane slope in RG and the
// square root of relative luminance in B. Accumulate gradients, not normals.
export function strata(map: T.Texture, p: V3, weights: V3) {
  const side = texture(map, p.zy)
  const cap = texture(map, vec2(p.x, p.z.negate()))
  const face = texture(map, p.xy)
  const gradient = vec3(0, side.g.sub(0.5), side.r.sub(0.5))
    .mul(weights.x)
    .add(vec3(cap.r.sub(0.5), 0, cap.g.oneMinus().sub(0.5)).mul(weights.y))
    .add(vec3(face.r.sub(0.5), face.g.sub(0.5), 0).mul(weights.z))
  const value = dot(vec3(side.b, cap.b, face.b), weights)
  return { gradient, value }
}
export function plane(map: T.Texture, p: V3) {
  const tile = texture(map, vec2(p.x, p.z.negate()))
  return { gradient: vec3(tile.r.sub(0.5), 0, tile.g.oneMinus().sub(0.5)), value: tile.b }
}
