import { materialMap } from './material-sources'
import * as T from 'three/webgpu'

// Linear packed surface scans. Keep the lifetime of the selected maps tied
// to the material graph, not the camera or individual render passes.
export function surfaceMaps<S extends Record<string, string | undefined>>(
  sources: S,
  signal?: AbortSignal,
) {
  const loader = new T.TextureLoader()
  const loads: Promise<void>[] = []
  function load(url: string) {
    let map!: T.Texture
    loads.push(
      new Promise<void>((resolve, reject) => {
        if (signal) {
          const image = new Image()
          map = new T.Texture(image)
          function abort() {
            image.onload = image.onerror = null
            image.removeAttribute('src')
            reject(signal!.reason)
          }
          signal.addEventListener('abort', abort, { once: true })
          image.onload = () => {
            signal.removeEventListener('abort', abort)
            map.needsUpdate = true
            resolve()
          }
          image.onerror = () => {
            signal.removeEventListener('abort', abort)
            reject(new Error('표면 자료를 열 수 없습니다. ' + url))
          }
          image.src = url
        } else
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
    return materialMap(map)
  }
  const maps: Record<string, T.Texture> = {}
  for (const [key, url] of Object.entries(sources)) if (url !== undefined) maps[key] = load(url)
  return {
    maps: maps as { [K in keyof S]: S[K] extends string ? T.Texture : T.Texture | undefined },
    ready: Promise.all(loads).then(() => {}),
    dispose: () => Object.values(maps).forEach((map) => map.dispose()),
  }
}
