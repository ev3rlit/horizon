import * as T from 'three/webgpu'
import { dFdx, dFdy, dot, Fn, If, texture, vec2, vec3, vec4 } from 'three/tsl'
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

// Keep the lifetime of linear packed scans tied to their material graph.
export function surfaceMaps<S extends Record<string, string | undefined>>(sources: S, biome?: Biome) {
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
  const maps: Record<string, T.Texture> = {}
  for (const [key, url] of Object.entries(sources)) if (url !== undefined) maps[key] = load(url)
  return {
    maps: maps as { [K in keyof S]: S[K] extends string ? T.Texture : T.Texture | undefined },
    ready: Promise.all(loads).then(() => {}),
    dispose: () => Object.values(maps).forEach((map) => map.dispose()),
  }
}

export function surfaces(coastal: boolean, biome: Biome) {
  const desert = biome === 'sandstone'
  const { maps, ready, dispose } = surfaceMaps(
    {
      talus: biome ? talus : undefined,
      fluting: biome ? fluting : undefined,
      stone: desert ? wall : stone,
      lichen: desert ? dust : biome ? meadow : lichen,
      lava: biome === 'grassland' ? turf : lava,
      sediment: biome ? gravel : coastal ? sandMap : shingle,
    },
    biome,
  )
  return { ...maps, ready, dispose }
}

// Each packed sample has a linear tangent-plane slope in RG and the
// square root of relative luminance in B. Accumulate gradients, not normals.
type Sample = T.Node<'vec4'>
const top = (p: V3) => vec2(p.x, p.z.negate())
function combine(side: Sample, cap: Sample, face: Sample, weights: V3) {
  const gradient = vec3(0, side.g.sub(0.5), side.r.sub(0.5))
    .mul(weights.x)
    .add(vec3(cap.r.sub(0.5), 0, cap.g.oneMinus().sub(0.5)).mul(weights.y))
    .add(vec3(face.r.sub(0.5), face.g.sub(0.5), 0).mul(weights.z))
  const value = dot(vec3(side.b, cap.b, face.b), weights)
  return { gradient, value }
}
export function strata(map: T.Texture, p: V3, weights: V3) {
  return combine(texture(map, p.zy), texture(map, top(p)), texture(map, p.xy), weights)
}

// Only the close-up stone layer has a weight that is exactly zero over
// most of the ground. Implicit derivatives are undefined in varying
// control flow. Compute them for the whole quad before selecting pixels.
export function nearStrata(map: T.Texture, p: V3, weights: V3, exposed: T.Node<'bool'>) {
  const packed = Fn(() => {
    const uv = p.toVar()
    const dx = dFdx(uv).toVar(),
      dy = dFdy(uv).toVar()
    const result = vec4(0).toVar()
    If(exposed, () => {
      const side = texture(map, uv.zy).grad(dx.zy, dy.zy)
      const cap = texture(map, top(uv)).grad(top(dx), top(dy))
      const face = texture(map, uv.xy).grad(dx.xy, dy.xy)
      const { gradient, value } = combine(side, cap, face, weights)
      result.assign(vec4(gradient, value))
    })
    return result
  })()
  return { gradient: packed.xyz, value: packed.w }
}
export function plane(map: T.Texture, p: V3) {
  const tile = texture(map, vec2(p.x, p.z.negate()))
  return { gradient: vec3(tile.r.sub(0.5), 0, tile.g.oneMinus().sub(0.5)), value: tile.b }
}
