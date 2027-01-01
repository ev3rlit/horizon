import { observationMath as math } from '../../engine'
import { importMaterialChannel } from './image-channel'

/** Decode straight RGBA and use linear opacity exactly once as the represented fraction of a cell. */
export function spatialImage(input: {
  width: number
  height: number
  rgba: ArrayLike<number>
  encoding: 'srgb8' | 'linear8' | 'float'
  spacing?: math.Point2
}) {
  const { width, height, rgba, encoding, spacing = [1, 1] } = input
  if (!['srgb8', 'linear8', 'float'].includes(encoding)) throw RangeError('image.encoding')
  const read = (role: Parameters<typeof importMaterialChannel>[3]) =>
    importMaterialChannel(width, height, rgba, role, encoding)
  const weight = Float64Array.from(read('alpha'), (a) => a * spacing[0] * spacing[1])
  const channel = (values: Float32Array): math.Grid => ({ width, height, values, spacing, weight })
  const red = read('red'),
    green = read('green'),
    blue = read('blue')
  const saturation = Float32Array.from(red, (r, i) => {
    const hi = Math.max(r, green[i], blue[i])
    return hi === 0 ? 0 : (hi - Math.min(r, green[i], blue[i])) / hi
  })
  const y = channel(read('luma'))
  math.validate(y)
  return {
    red: channel(red),
    green: channel(green),
    blue: channel(blue),
    luminance: y,
    saturation: channel(saturation),
  }
}

/** Group covered linear RGB triplets by equal-width bins. Break palette ties by the RGB index. */
export function imagePalette(channels: ReturnType<typeof spatialImage>, bins = 8) {
  if (!Number.isInteger(bins) || bins < 1 || bins > 64) throw RangeError('palette.bins')
  const { red: r, green: g, blue: b } = channels
  math.aligned(r, g)
  math.aligned(r, b)
  const bin = (x: number) => {
    if (!(x >= 0 && x <= 1)) throw RangeError('palette.channel')
    return Math.min(bins - 1, Math.floor(x * bins))
  }
  const histogram = new Float64Array(bins ** 3)
  for (let i = 0; i < r.values.length; i++) {
    const w = math.weightAt(r, i),
      y = math.weightAt(g, i),
      z = math.weightAt(b, i)
    if (!w || !y || !z) continue
    if (w !== y || w !== z) throw RangeError('palette.weight')
    histogram[(bin(r.values[i]) * bins + bin(g.values[i])) * bins + bin(b.values[i])] += w
  }
  const palette = []
  for (let k = 0; k < histogram.length; k++)
    if (histogram[k] > 0)
      palette.push({
        mass: histogram[k],
        index: k,
        rgb: [Math.floor(k / bins ** 2), Math.floor(k / bins) % bins, k % bins].map(
          (i) => (i + 0.5) / bins,
        ),
      })
  palette.sort((a, b) => b.mass - a.mass || a.index - b.index)
  return { histogram, palette }
}

/** Return RMS contrast, brightness centroid in cell-space fractions and gradient-threshold coverage. */
export function imageComposition(y: math.Grid, threshold: number, edge: math.Boundary = 'valid') {
  if (!(threshold >= 0 && Number.isFinite(threshold))) throw RangeError('image.threshold')
  const { magnitude, laplacian } = math.gradient(y, edge)
  let mx = 0,
    my = 0,
    brightness = 0
  for (let i = 0; i < y.values.length; i++) {
    const w = math.weightAt(y, i)
    if (!w) continue
    const light = w * y.values[i]
    brightness += light
    mx += (light * ((i % y.width) + 0.5)) / y.width
    my += (light * (Math.floor(i / y.width) + 0.5)) / y.height
  }
  const edges = Float64Array.from(magnitude.values, (v) => Number(v > threshold))
  return {
    contrast: math.moments(y).standardDeviation,
    center: brightness > 0 ? [mx / brightness, my / brightness] : null,
    edgeDensity: math.moments({ ...magnitude, values: edges }).mean,
    sharpness: math.moments(laplacian).variance,
  }
}
