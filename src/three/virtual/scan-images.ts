import * as T from 'three/webgpu'
// Decode large JPEGs off the submission path. A seek can cancel the fetch
// or arrive after decode began, in which case the bitmap still needs closing.
export function scanImages(
  urls: string[],
  sizes: number[],
  signal: AbortSignal,
  gpu?: T.WebGPURenderer,
  repeat = false,
) {
  const maps = urls.map(() => {
    const map = new T.Texture()
    if (repeat) map.wrapS = map.wrapT = T.RepeatWrapping
    map.anisotropy = 4
    return map
  })
  maps[0].colorSpace = T.SRGBColorSpace
  const ready = Promise.all(
    urls.map(async (url, i) => {
      const response = await fetch(url, { signal })
      if (!response.ok) throw Error('Missing scan image: ' + url)
      const blob = await response.blob()
      signal.throwIfAborted()
      const bitmap = await createImageBitmap(blob, { imageOrientation: gpu ? 'from-image' : 'flipY' })
      if (bitmap.width !== sizes[i] || bitmap.height !== sizes[i]) {
        bitmap.close()
        throw Error('Incorrect scan dimensions: ' + url)
      }
      if (signal.aborted) {
        bitmap.close()
        return
      }
      const map = maps[i]
      map.image = bitmap
      map.needsUpdate = true
      gpu?.initTexture(map)
    }),
  )
  return {
    value: maps,
    ready,
    dispose() {
      for (const map of maps) {
        map.dispose()
        if (map.image instanceof ImageBitmap) map.image.close()
      }
    },
  }
}
