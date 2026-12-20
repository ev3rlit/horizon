const size = 1024
const levels = Math.log2(size) + 1
export const stencilBytes = (4 * size * size - 1) / 3

// Author markings once at startup. Only the ink coverage is uploaded.
export function stencil(device: GPUDevice, usage: number) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  g.fillStyle = 'white'
  const text = (value: string, x: number, y: number, px: number) => {
    g.font = '900 ' + px + 'px Helvetica, Arial, sans-serif'
    g.fillText(value, x, y)
  }
  text('07', 64, 496, 540)
  g.fillRect(112, 553, 540, 18)
  text('MERIDIAN', 106, 681, 107)
  text('SOUTH ARRAY    /    4198', 116, 750, 42)
  for (let i = 0; i < 43; i++)
    g.fillRect(115 + i * 12.4, 804, i % 4 === 0 ? 9 : 4, i % 5 === 0 ? 83 : 57)
  for (let i = 0; i < 6; i++) g.fillRect(818, 128 + i * 127, 73, 40)
  g.beginPath()
  g.moveTo(855, 36)
  g.lineTo(934, 96)
  g.lineTo(776, 96)
  g.fill()
  const pixels = g.getImageData(0, 0, size, size).data
  const alpha = new Uint8Array(size * size)
  for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3]
  const texture = device.createTexture({
    size: [size, size],
    format: 'r8unorm',
    usage,
    mipLevelCount: levels,
  })
  // Reduce the coverage in place. Alpha is linear, including the narrow
  // ticks that become much smaller than a pixel from the observation deck.
  for (let mipLevel = 0; mipLevel < levels; mipLevel++) {
    const n = size >> mipLevel
    if (mipLevel) {
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const i = 4 * n * y + 2 * x
          alpha[y * n + x] = (alpha[i] + alpha[i + 1] + alpha[i + 2 * n] + alpha[i + 2 * n + 1] + 2) >> 2
        }
      }
    }
    device.queue.writeTexture({ texture, mipLevel }, alpha.subarray(0, n * n), { bytesPerRow: n }, [
      n,
      n,
    ])
  }
  return texture
}
