import * as T from 'three/webgpu'

// Linear packed surface scans. Keep the lifetime of the selected maps tied
// to the material graph, not the camera or individual render passes.
export function surfaceMaps<S extends Record<string, string | undefined>>(sources: S) {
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
        map.anisotropy = 4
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
