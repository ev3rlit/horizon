// Poly Haven CC0, sand_03 and mud_cracked_dry_riverbed_002.
// Credits and source hashes in examples/studio/assets/desert/{NOTICE.txt,sources.json}.
// RG = tangent slopes, B = diffuse value. Preserve these as data, not sRGB light.
// Share the desert textures with the main renderer. The standalone library
// build still embeds them when producing the offline HTML.
import sand from '../assets/desert/sand.jpg?url'
import crust from '../assets/desert/clay.jpg?url'

export function groundScans(device: GPUDevice, usage: number) {
  return Promise.all([sand, crust].map((source) => upload(device, usage, source)))
}
async function upload(device: GPUDevice, usage: number, source: string) {
  const img = new Image()
  img.src = source
  await img.decode()
  const size = img.naturalWidth
  const mipLevelCount = Math.floor(Math.log2(size)) + 1
  const texture = device.createTexture({
    size: [size, size],
    mipLevelCount,
    usage,
    format: 'rgba8unorm',
  })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d', { willReadFrequently: true })!
  c.drawImage(img, 0, 0)
  for (let mipLevel = 0; mipLevel < mipLevelCount; mipLevel++) {
    const width = size >> mipLevel
    if (mipLevel) c.drawImage(canvas, 0, 0, width * 2, width * 2, 0, 0, width, width)
    const pixels = c.getImageData(0, 0, width, width)
    device.queue.writeTexture({ texture, mipLevel }, pixels.data, { bytesPerRow: 4 * width }, [
      width,
      width,
    ])
  }
  return texture
}
