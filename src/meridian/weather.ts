// Authored in metres. Each stamp consists of a fractured patch, exposed primer
// and occasional bright flecks; the other channel stores thin machining marks.
export function weather(device: GPUDevice, usage: number) {
  const resolution = 2048
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = resolution
  const c = canvas.getContext('2d', { willReadFrequently: true })!
  let seed = 13761
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  c.fillStyle = '#000'
  c.fillRect(0, 0, resolution, resolution)
  for (let i = 0; i < 1640; i++) {
    const x = resolution * rand(),
      y = resolution * rand(),
      r = 1 + rand() ** 6 * 10
    for (let j = 0; j < 2 + r; j++) {
      const u = x + (rand() - 0.5) * r * 2.6,
        v = y + (rand() - 0.5) * r * 1.65
      const w = (0.24 + rand() ** 2) * r * 0.62
      c.fillStyle = 'rgb(' + Math.floor(75 + 180 * rand()) + ' 0 0)'
      c.beginPath()
      for (let k = 0; k < 10; k++) {
        const a = k * 0.62832,
          d = (0.3 + rand()) * w
        c.lineTo(u + d * Math.sin(a), v + 0.76 * d * Math.cos(a))
      }
      c.fill()
    }
  }
  c.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 3100; i++) {
    const x = resolution * rand(),
      y = resolution * rand()
    const span = 4 + rand() ** 4 * 260,
      dy = span * (rand() - 0.5) * 0.21
    c.lineWidth = 0.6 + rand() ** 3 * 2.3
    c.strokeStyle = 'rgb(0 ' + Math.floor(25 + rand() ** 3 * 210) + ' 0)'
    c.beginPath()
    c.moveTo(x, y)
    c.quadraticCurveTo(x + span * 0.55, y + dy * 0.6 + rand() * 3, x + span, y + dy)
    c.stroke()
  }
  // Deep scores often start at a lifted flake and run only part of a
  // panel. Leave interruptions where the tool skipped across high spots.
  for (let i = 0; i < 126; i++) {
    const x = resolution * rand(),
      y = resolution * rand()
    const run = 53 + 283 * rand() ** 2
    const slope = (rand() - 0.5) * 0.448
    const start = rand() * 6.28
    const gauge = 0.8 + 2.4 * rand()
    for (let j = 0; j < 9; j++) {
      if (j && rand() < 0.25) continue
      c.lineWidth = gauge * (1 - (0.83 * j) / 9)
      c.strokeStyle = 'rgb(0 ' + (126 + Math.floor(128 * rand())) + ' 0)'
      c.beginPath()
      for (let k = 0; k <= 3; k++) {
        const d = ((j + k / 3) * run) / 9
        c.lineTo(x + d, y + slope * d + 1.3 * Math.sin(start + d * 0.017) + rand() * 0.46)
      }
      c.stroke()
    }
  }
  c.globalCompositeOperation = 'source-over'
  const texture = device.createTexture({
    size: [resolution, resolution],
    mipLevelCount: 12,
    format: 'rg8unorm',
    usage,
  })
  for (let mipLevel = 0; mipLevel < 12; mipLevel++) {
    const size = resolution >> mipLevel
    if (mipLevel) c.drawImage(canvas, 0, 0, size * 2, size * 2, 0, 0, size, size)
    const rgba = c.getImageData(0, 0, size, size).data
    const data = new Uint8Array(size * size * 2)
    for (let i = 0; i < data.length; i += 2) {
      data[i] = rgba[i * 2]
      data[i + 1] = rgba[i * 2 + 1]
    }
    device.queue.writeTexture({ texture, mipLevel }, data, { bytesPerRow: size * 2 }, [size, size])
  }
  return texture
}
