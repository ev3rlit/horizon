import { hash } from './field-noise.js'

// Real part of a periodic, directional spectrum. The complex representation
// is a travelling wave for each k, so taking Re also supplies its conjugate
// at -k. Phases are absolute simulation time, even for a backwards seek.
// See Tessendorf, Simulating Ocean Water, SIGGRAPH course notes, 2001.
export function oceanSpectrum(seed: number, span: number, peakWind: number, rmsSlope: number, n = 128) {
  if (
    !Number.isInteger(n) ||
    n < 8 ||
    n > 512 ||
    n & (n - 1) ||
    !(span > 0 && peakWind > 0 && rmsSlope > 0)
  )
    throw RangeError('Invalid sea spectrum')
  const N = n * n,
    step = span / n,
    mask = n - 1
  const real = new Float32Array(N),
    imag = new Float32Array(N)
  const amplitude = new Float32Array(N),
    angle = new Float32Array(N),
    speed = new Float32Array(N)
  const rev = new Uint16Array(n)
  const c = new Float32Array(n),
    s = new Float32Array(n)
  const tau = Math.PI * 2
  for (let j = 0; j < n; j++) {
    rev[j] = (rev[j >> 1] >> 1) | ((j & 1) * (n >> 1))
    c[j] = Math.cos((tau * j) / n)
    s[j] = Math.sin((tau * j) / n)
  }
  const L = (peakWind * peakWind) / 9.81
  let energy = 0,
    heightEnergy = 0
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      if (!i && !j) continue
      const x = ((i < n / 2 ? i : i - n) * tau) / span,
        z = ((j < n / 2 ? j : j - n) * tau) / span
      const k = Math.hypot(x, z)
      const align = (z * 0.978 - x * 0.208) / k
      const directional = (0.085 + 0.915 * align ** 2) * (align < 0 ? 0.075 : 1)
      const density = (directional * Math.exp(-1 / (k * L) ** 2 - (k * step * 0.52) ** 2)) / k ** 4
      const r = Math.sqrt(-2 * Math.log(Math.max(1e-10, hash(i, j, seed + 485))))
      const value = r * Math.sqrt(density)
      const index = j * n + i
      amplitude[index] = value
      angle[index] = tau * hash(i, j, seed + 1155)
      speed[index] = Math.sqrt(9.81 * k)
      const derivative = (Math.sin(x * step) ** 2 + Math.sin(z * step) ** 2) / step ** 2
      energy += 0.5 * value ** 2 * derivative
      heightEnergy += 0.5 * value ** 2
    }
  const scale = rmsSlope / Math.sqrt(energy)
  const range = 4 * Math.sqrt(heightEnergy) * scale
  for (let i = 0; i < N; i++) amplitude[i] *= scale
  function butterflies(base: number, stride: number) {
    for (let m = 1; m < n; m *= 2) {
      const rate = n / (2 * m)
      for (let i = 0; i < n; i += 2 * m)
        for (let j = 0; j < m; j++) {
          const k = j * rate,
            ia = base + (i + j) * stride,
            ib = ia + m * stride
          const r = real[ib] * c[k] - imag[ib] * s[k],
            v = real[ib] * s[k] + imag[ib] * c[k]
          real[ib] = real[ia] - r
          imag[ib] = imag[ia] - v
          real[ia] += r
          imag[ia] += v
        }
    }
  }
  const pixels = new Uint8Array(N * 4)
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 127 + 128)))
  function evaluate(time: number) {
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) {
        const k = z * n + x,
          dst = rev[z] * n + rev[x],
          phase = angle[k] - time * speed[k]
        real[dst] = amplitude[k] * Math.cos(phase)
        imag[dst] = amplitude[k] * Math.sin(phase)
      }
    for (let row = 0; row < n; row++) butterflies(row * n, 1)
    for (let col = 0; col < n; col++) butterflies(col, n)
    // Periodic central differences. Signed RG are metric slopes, B is
    // height, A is a local crest indicator, not a prepainted foam mask.
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) {
        const i = z * n + x,
          h = real[i]
        const l = real[z * n + ((x - 1) & mask)],
          r = real[z * n + ((x + 1) & mask)]
        const u = real[((z - 1) & mask) * n + x],
          d = real[((z + 1) & mask) * n + x]
        pixels[4 * i] = byte((r - l) / (2 * step) / 0.66)
        pixels[4 * i + 1] = byte((d - u) / (2 * step) / 0.66)
        pixels[4 * i + 2] = byte(h / range)
        pixels[4 * i + 3] = byte((4 * h - l - r - u - d) / step)
      }
    return pixels
  }
  return { pixels, n, span, range, evaluate }
}
