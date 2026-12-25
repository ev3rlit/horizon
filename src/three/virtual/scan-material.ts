import { scanImages } from './scan-images'
import * as T from 'three/webgpu'
import { texture, uniform, uv } from 'three/tsl'
import { scanResidency } from './scan-residency'
import { surfaceMaps } from '../surface-maps'
import cliffBase from '../../../examples/studio/assets/virtual/multiscale/coastal_cliff_04-base.png?url'
import cliffSurface from '../../../examples/studio/assets/virtual/multiscale/coastal_cliff_04-surface.rgba.bin?url'
import cliffDetail from '../../../examples/studio/assets/virtual/multiscale/coastal_cliff_04-detail.r8.bin?url'
import ledgeBase from '../../../examples/studio/assets/virtual/multiscale/coast_land_rocks_02-base.png?url'
import ledgeSurface from '../../../examples/studio/assets/virtual/multiscale/coast_land_rocks_02-surface.rgba.bin?url'
import ledgeDetail from '../../../examples/studio/assets/virtual/multiscale/coast_land_rocks_02-detail.r8.bin?url'

const sources = {
  coastal_cliff_04: { color: cliffBase, surface: cliffSurface, detail: cliffDetail },
  coast_land_rocks_02: { color: ledgeBase, surface: ledgeSurface, detail: ledgeDetail },
}

// Preserve numeric channels exactly. The alpha byte holds roughness and must
// never premultiply the tangent-space normal during browser image decoding.
function plane(
  url: string,
  size: number,
  format: typeof T.RedFormat | typeof T.RGBAFormat,
  signal: AbortSignal,
) {
  const map = new T.DataTexture(null, size, size, format)
  map.generateMipmaps = true
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.anisotropy = 4
  map.wrapS = map.wrapT = T.RepeatWrapping
  const ready = fetch(url, { signal }).then(async (res) => {
    if (!res.ok || !res.body) throw Error('Missing scan plane: ' + url)
    const raw = res.body.pipeThrough(new DecompressionStream('gzip'))
    const bytes = await new Response(raw).arrayBuffer()
    signal.throwIfAborted()
    if (bytes.byteLength !== size * size * (format === T.RedFormat ? 1 : 4))
      throw Error('Invalid scan plane: ' + url)
    map.image.data = new Uint8Array(bytes)
    map.needsUpdate = true
  })
  return { map, ready }
}

export function multiscaleMaps(name: keyof typeof sources, signal: AbortSignal) {
  const src = sources[name]
  const base = surfaceMaps({ color: src.color })
  const surface = plane(src.surface, 1024, T.RGBAFormat, signal)
  const detail = plane(src.detail, 2048, T.RedFormat, signal)
  return {
    maps: { color: base.maps.color, normal: surface.map, detail: detail.map },
    ready: Promise.all([base.ready, surface.ready, detail.ready]),
    dispose() {
      base.dispose()
      surface.map.dispose()
      detail.map.dispose()
    },
  }
}

// The reactive mode multiplexes three bindings. Predictive mode adds a
// separate original set so both surfaces can be shaded in a single draw.
export function adaptiveScanMaps(
  name: keyof typeof sources,
  original: { color: string; normal: string; arm: string },
  invalidate: () => void,
  predictive: boolean,
  gpu?: T.WebGPURenderer,
) {
  function pixel(r: number, g: number, b: number, a = 255) {
    const map = new T.DataTexture(new Uint8Array([r, g, b, a]), 1, 1)
    // Three decides between textureLoad and textureSample when compiling
    // the first frame. Even a one-pixel stand-in needs a filtering sampler.
    map.magFilter = T.LinearFilter
    map.minFilter = T.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.anisotropy = 4
    map.needsUpdate = true
    return map
  }
  const color = pixel(102, 98, 91),
    normal = pixel(128, 128, 255, 206),
    neutral = pixel(128, 128, 128)
  color.colorSpace = T.SRGBColorSpace
  const stream = {
    color: texture(color, uv()),
    normal: texture(normal, uv()),
    third: texture(neutral, uv()),
    packed: uniform(1),
    high: predictive
      ? {
          color: texture(color.clone(), uv()),
          normal: texture(normal.clone(), uv()),
          arm: texture(neutral.clone(), uv()),
          weight: uniform(0),
        }
      : undefined,
  }
  const high = stream.high
  const standins = high && [high.color.value, high.normal.value, high.arm.value]
  function warm(maps: T.Texture[], ready: Promise<unknown>, signal: AbortSignal) {
    return ready.then(() => {
      if (predictive && gpu && !signal.aborted) for (const map of maps) gpu.initTexture(map)
    })
  }
  const src = sources[name]
  const residency = scanResidency<T.Texture[]>(
    (key, signal) => {
      if (key === 'original') {
        if (predictive)
          return scanImages(
            [original.color, original.normal, original.arm],
            [4096, 2048, 1024],
            signal,
            gpu,
            true,
          )
        const images = surfaceMaps(original, signal)
        const { color, normal, arm } = images.maps
        color.colorSpace = T.SRGBColorSpace
        return {
          value: [color, normal, arm],
          ready: warm([color, normal, arm], images.ready, signal),
          dispose: images.dispose,
        }
      }
      if (key === 'detail') {
        const detail = plane(src.detail, 2048, T.RedFormat, signal)
        return {
          value: [detail.map],
          ready: warm([detail.map], detail.ready, signal),
          dispose: () => detail.map.dispose(),
        }
      }
      const base = surfaceMaps({ color: src.color }, signal)
      base.maps.color.colorSpace = T.SRGBColorSpace
      const surface = plane(src.surface, 1024, T.RGBAFormat, signal)
      return {
        value: [base.maps.color, surface.map],
        ready: warm(
          [base.maps.color, surface.map],
          Promise.all([base.ready, surface.ready]).then(() => {
            const image = base.maps.color.image as HTMLImageElement
            if (image.width !== 512 || image.height !== 512)
              throw Error('Invalid scan base dimensions: ' + name)
          }),
          signal,
        ),
        dispose() {
          base.dispose()
          surface.map.dispose()
        },
      }
    },
    (tier, get, fade) => {
      if (high && standins) {
        const packed = tier === 'original' ? fade?.to : tier
        const base = packed && packed !== 'off' ? get('base') : [color, normal]
        const original = tier === 'original' || fade?.to === 'original' ? get('original') : standins
        high.color.value = original[0]
        high.normal.value = original[1]
        high.arm.value = original[2]
        high.weight.value = tier === 'original' ? 1 - (fade?.weight ?? 0) : (fade?.weight ?? 0)
        stream.color.value = base[0]
        stream.normal.value = base[1]
        stream.third.value = packed === 'multiscale' ? get('detail')[0] : neutral
        return
      }
      const maps = tier === 'off' ? [color, normal] : get(tier === 'original' ? 'original' : 'base')
      stream.color.value = maps[0]
      stream.normal.value = maps[1]
      stream.third.value = tier === 'multiscale' ? get('detail')[0] : (maps[2] ?? neutral)
      stream.packed.value = tier === 'original' ? 0 : 1
    },
    invalidate,
    predictive,
  )
  return {
    maps: { stream },
    residency,
    dispose() {
      residency.dispose()
      standins?.forEach((map) => map.dispose())
      color.dispose()
      normal.dispose()
      neutral.dispose()
    },
  }
}
