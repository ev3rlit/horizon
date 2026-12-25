import * as T from 'three/webgpu'
import { mipBytes } from '../../packages/engine/src/texture-budget'
import { detailSource } from './material-sources'

type Raw = { width: number; height: number; depth?: number; data: Uint8Array }
type Photo = (HTMLImageElement | ImageBitmap | HTMLCanvasElement) & {
  data?: undefined
  depth?: undefined
}
export function imageOf(map: T.Texture) {
  return map.image as Raw | Photo
}
export function payload(map: T.Texture, width = imageOf(map).width, height = imageOf(map).height) {
  const layers = imageOf(map).depth ?? 1
  return layers * (map.generateMipmaps ? mipBytes(width, height) : width * height * 4)
}

// Downsample all four channels independently for packed numerical fields.
// Canvas alpha compositing would discard e.g. normal data at zero height.
function halfArray(image: { width: number; height: number; depth?: number; data: Uint8Array }) {
  const { width: w, height: h, data: src, depth = 1 } = image
  const width = Math.max(1, w >> 1),
    height = Math.max(1, h >> 1)
  const data = new Uint8Array(width * height * depth * 4)
  for (let z = 0; z < depth; z++)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const start = ((z * h + 2 * y) * w + 2 * x) * 4
        const dx = w > 1 ? 4 : 0,
          dy = h > 1 ? w * 4 : 0
        for (let c = 0; c < 4; c++) {
          const k = start + c
          data[((z * height + y) * width + x) * 4 + c] =
            (src[k] + src[k + dx] + src[k + dy] + src[k + dx + dy] + 2) >> 2
        }
      }
  return { width, height, depth, data }
}

export function reduced(map: T.Texture, side: number) {
  const source = imageOf(map)
  if (source.data) {
    let level: Raw = source
    while (Math.max(level.width, level.height) > side) level = halfArray(level)
    return level
  }
  const canvas = document.createElement('canvas')
  const ratio = side / Math.max(source.width, source.height)
  canvas.width = Math.max(1, Math.floor(source.width * ratio))
  canvas.height = Math.max(1, Math.floor(source.height * ratio))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

export function streamable(map: T.Texture) {
  return (
    !!imageOf(map)?.width &&
    !!imageOf(map).height &&
    map.type === T.UnsignedByteType &&
    map.format === T.RGBAFormat &&
    !map.isRenderTargetTexture &&
    !map.mipmaps?.length &&
    !('isCubeTexture' in map) &&
    !('isData3DTexture' in map) &&
    !('isCanvasTexture' in map) &&
    !('isCompressedTexture' in map) &&
    !('isVideoTexture' in map) &&
    !('isStorageTexture' in map) &&
    (!imageOf(map).data || imageOf(map).data instanceof Uint8Array) &&
    map.userData.materialStreaming !== false
  )
}

// Global repeating fields have no finite projected extent. Resolve their
// resident level once before the first GPU upload, preserving texture identity.
export function fitFields(maps: Set<T.Texture>, limit: number) {
  const levels = [...maps]
    .filter(streamable)
    .map((map) => ({
      map,
      bytes: payload(map),
      side: Math.max(imageOf(map).width, imageOf(map).height),
    }))
  let total = levels.reduce((sum, row) => sum + row.bytes, 0)
  while (total > limit) {
    const r = levels.filter((l) => l.side > 1).sort((a, b) => b.bytes - a.bytes)[0]
    if (!r) throw RangeError('Material budget cannot hold the base textures')
    total -= r.bytes
    r.side = Math.max(1, r.side >> 1)
    const extent = Math.max(imageOf(r.map).width, imageOf(r.map).height)
    const scale = imageOf(r.map).data ? 2 ** -Math.floor(Math.log2(extent / r.side)) : r.side / extent
    r.bytes = payload(
      r.map,
      Math.max(1, Math.floor(imageOf(r.map).width * scale)),
      Math.max(1, Math.floor(imageOf(r.map).height * scale)),
    )
    total += r.bytes
  }
  const restore = new Map<T.Texture, T.Texture['source']>()
  for (const { map, side } of levels) {
    if (side === Math.max(imageOf(map).width, imageOf(map).height)) continue
    restore.set(map, map.source)
    map.source = new T.TextureSource(reduced(map, side))
    map.needsUpdate = true
  }
  return {
    bytes: total,
    count: levels.length,
    reduced: restore.size,
    dispose() {
      for (const [map, src] of restore) {
        map.dispose()
        map.source = src
        map.needsUpdate = true
      }
    },
  }
}

export function prepareMap(map: T.Texture, side: number) {
  const detail = detailSource(map)
  const original = map.source
  const width = detail?.width ?? imageOf(map).width,
    height = detail?.height ?? imageOf(map).height
  if (Math.max(imageOf(map).width, imageOf(map).height) > side) {
    map.source = new T.TextureSource(reduced(map, side))
    map.needsUpdate = true
  }
  return {
    map,
    bytes: payload(map, width, height),
    async load(signal: AbortSignal) {
      const high = map.clone()
      if (detail) {
        const response = await fetch(detail.url, { signal })
        if (!response.ok) throw Error('Missing texture ' + detail.url)
        const image = await createImageBitmap(await response.blob(), {
          imageOrientation: map.flipY ? 'flipY' : 'from-image',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        })
        if (signal.aborted || image.width !== width || image.height !== height) {
          image.close()
          signal.throwIfAborted()
          throw Error('Invalid material texture dimensions')
        }
        high.source = new T.TextureSource(image)
      } else high.source = original
      high.needsUpdate = true
      return high
    },
    free(high: T.Texture) {
      high.dispose()
      if (detail) (high.image as ImageBitmap).close()
    },
    dispose() {
      if (map.source !== original) {
        map.dispose()
        map.source = original
        map.needsUpdate = true
      }
    },
  }
}
