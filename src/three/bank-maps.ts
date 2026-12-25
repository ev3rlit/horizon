import { materialMap } from './material-sources'
import * as T from 'three/webgpu'
import colorUrl from '../../examples/studio/assets/alpine/bank/color.jpg?url'
import normalUrl from '../../examples/studio/assets/alpine/bank/normal.jpg?url'
import propertiesUrl from '../../examples/studio/assets/alpine/bank/properties.jpg?url'

// Source rows run north to south. Keep the array unflipped and invert the
// tangent Y component when projecting OpenGL normals into world coordinates.
export function bankMaps(slices?: string[][]) {
  const size = slices ? 512 : 1024
  const depth = 4
  function array() {
    const map = new T.DataArrayTexture(new Uint8Array(size * size * depth * 4), size, size, depth)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.magFilter = T.LinearFilter
    map.minFilter = T.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.anisotropy = 4
    return materialMap(map)
  }
  const color = array(),
    relief = array()
  color.colorSpace = T.SRGBColorSpace
  const loader = new T.ImageLoader()
  const sources = slices ?? [[colorUrl, normalUrl, propertiesUrl]]
  const ready = Promise.all(
    sources.map((row) => Promise.all(row.map((url) => loader.loadAsync(url)))),
  ).then((rows) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    for (let layer = 0; layer < depth; layer++) {
      const [albedo, normal, properties] = rows[slices ? layer : 0]
      function read(image: HTMLImageElement) {
        if (image.width !== size || image.height !== size * (slices ? 1 : depth))
          throw Error('지표 텍스처 배열의 크기가 다릅니다.')
        ctx.drawImage(image, 0, slices ? 0 : layer * size, size, size, 0, 0, size, size)
        return ctx.getImageData(0, 0, size, size).data
      }
      const rgb = read(albedo),
        n = read(normal),
        material = read(properties)
      const offset = layer * rgb.length
      // sRGB decoding leaves the AO in alpha linear. The second array is
      // linear throughout (normal XY, perceptual roughness, relative height).
      color.image.data!.set(rgb, offset)
      relief.image.data!.set(n, offset)
      for (let i = 0; i < rgb.length; i += 4) {
        color.image.data![offset + i + 3] = material[i]
        relief.image.data![offset + i + 2] = material[i + 1]
        relief.image.data![offset + i + 3] = material[i + 2]
      }
    }
    color.needsUpdate = relief.needsUpdate = true
  })
  return {
    color,
    relief,
    ready,
    dispose() {
      color.dispose()
      relief.dispose()
    },
  }
}
