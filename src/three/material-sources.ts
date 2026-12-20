import type { Texture } from 'three/webgpu'

// TSL closures may create their texture nodes only during shader compilation.
// Collect the backing maps synchronously while building the stage, before upload.
let collecting: Set<Texture> | undefined
export function collectMaterialMaps<T>(maps: Set<Texture> | undefined, build: () => T) {
  const previous = collecting
  collecting = maps
  try {
    return build()
  } finally {
    collecting = previous
  }
}
export function materialMap<T extends Texture>(map: T) {
  collecting?.add(map)
  return map
}

type Detail = { url: string; width: number; height: number }
const originals = new WeakMap<Texture, Detail>()
/** Optional authored LOD. Only the small image has to be decoded at scene load. */
export function materialDetail(map: Texture, source: Detail) {
  originals.set(map, source)
}
export function detailSource(map: Texture) {
  return originals.get(map)
}
