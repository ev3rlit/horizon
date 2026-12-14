import { PNG } from 'pngjs'

// Same 4.096 km square as the drainage diagnostic. A fixed 315° light
// at 35° elevation. No user material, sky, cast shadow or camera distance.
export function plate(height, flow) {
  const side = 513,
    n = side + 2
  const image = new PNG({ width: side, height: side })
  const pixels = Float32Array.from({ length: n * n }, (_, k) =>
    height(800 + 8 * ((k % n) - 1), -3376 + 8 * (Math.floor(k / n) - 1)),
  )
  const u = Math.sin((35 * Math.PI) / 180),
    v = Math.SQRT1_2 * Math.cos((35 * Math.PI) / 180)
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const p = (j + 1) * n + i + 1,
        offset = 4 * (j * side + i)
      const dx = pixels[p + 1] - pixels[p - 1],
        dz = pixels[p + n] - pixels[p - n]
      const lit = (v * (dx + dz) + 16 * u) / Math.hypot(dx, dz, 16)
      const value = Math.round(50 + 194 * Math.max(-0.2, lit))
      image.data.fill(value, offset, offset + 3)
      image.data[offset + 3] = 255
    }
  const shade = PNG.sync.write(image, { colorType: 0 })
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      if (!flow[Math.floor(j / 2) * 257 + Math.floor(i / 2)]) continue
      const k = 4 * (j * side + i)
      image.data[k] = 0
      image.data[k + 1] = 120
      image.data[k + 2] = 191
    }
  return { shade, flow: PNG.sync.write(image, { colorType: 2 }) }
}
