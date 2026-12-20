import * as T from 'three/webgpu'

// The alpine shader already uses 16 texture slots. Four repeating fields
// share one array so the original and packed scans can overlap on WebGPU.
export function scanTiles(sources: T.Texture[], loaded: Promise<unknown>, size: number) {
  const map = new T.DataArrayTexture(
    new Uint8Array(size * size * 4 * sources.length),
    size,
    size,
    sources.length,
  )
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  const ready = loaded.then(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    // Match TextureLoader's vertical flip when copying to an unflipped array.
    ctx.translate(0, size)
    ctx.scale(1, -1)
    sources.forEach((source, i) => {
      ctx.drawImage(source.image as HTMLImageElement, 0, 0, size, size)
      map.image.data!.set(ctx.getImageData(0, 0, size, size).data, i * size * size * 4)
    })
    map.needsUpdate = true
  })
  return { map, ready, dispose: () => map.dispose() }
}
