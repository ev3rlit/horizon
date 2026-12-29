import {
  average,
  luminance,
  qDistance,
  type MaterialSampleSet,
  type MaterialCaptures,
} from './research-samples'

type Samples = ArrayLike<number>

// A flat field has all its mass in a separate bin.  This also avoids 0/0 in TV.
export function tv(a: Samples, b: Samples) {
  let x = 0,
    y = 0,
    delta = 0
  for (let k = 0; k < a.length; k++) {
    x += a[k]
    y += b[k]
  }
  if (!x || !y) return x === y ? 0 : 1
  for (let k = 0; k < a.length; k++) delta += Math.abs(a[k] / x - b[k] / y)
  return delta / 2
}

export function histogram(rgb: Samples) {
  const bins = new Uint32Array(512)
  const bin = (v: number) => Math.min(7, Math.floor(8 * v))
  for (let i = 0; i < rgb.length; i += 3)
    bins[64 * bin(rgb[i]) + 8 * bin(rgb[i + 1]) + bin(rgb[i + 2])]++
  return bins
}

export function tangent(normal: Samples, angle = false) {
  const out = new Float64Array(normal.length / 3)
  for (let i = 0; i < out.length; i++) {
    const len = Math.hypot(normal[i * 3], normal[i * 3 + 1])
    out[i] = angle ? Math.atan2(len, normal[i * 3 + 2]) : len
  }
  return out
}

export function energy({ width, height }: MaterialSampleSet, data: Samples) {
  const bands: number[] = []
  while (bands.length < 8 && Math.min(width, height) > 8) {
    const w = Math.floor(width / 2),
      h = Math.floor(height / 2)
    const low = new Float64Array(w * h)
    let sum = 0
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = 2 * j * width + 2 * i
        const a = data[k],
          b = data[k + 1],
          c = data[k + width],
          d = data[k + width + 1]
        const mean = (a + b + c + d) / 4
        low[j * w + i] = mean
        sum += (a - mean) ** 2 + (b - mean) ** 2 + (c - mean) ** 2 + (d - mean) ** 2
      }
    bands.push(sum / (4 * w * h))
    data = low
    width = w
    height = h
  }
  return bands
}

// Welford updates keep a large common height datum out of the covariance sums.
type Correlation = { constant: number; coefficient: number }
export function pearson(a: Samples, b: Samples, width: number, dx = 0, dy = 0): Correlation {
  let n = 0,
    x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0
  const length = a.length - dy * width
  for (let i = 0; i < length; i++) {
    if (dx && i % width >= width - dx) continue
    const u = a[i],
      v = b[i + dy * width + dx]
    const du = u - x,
      dv = v - y
    n++
    x += du / n
    y += dv / n
    xx += du * (u - x)
    yy += dv * (v - y)
    xy += du * (v - y)
  }
  const constant = (xx === 0 ? 1 : 0) + (yy === 0 ? 2 : 0)
  return { constant, coefficient: constant ? 0 : xy / Math.sqrt(xx * yy) }
}

export function correlationDistance(a: Correlation, b: Correlation) {
  if (a.constant || b.constant) return a.constant === b.constant ? 0 : 1
  return Math.abs(a.coefficient - b.coefficient)
}

function extract({ width, height, extentM }: MaterialSampleSet, h: Samples, threshold: number) {
  const mask = new Uint8Array(h.length),
    orientations = new Float64Array(12)
  const sx = width / extentM[0],
    sy = height / extentM[1]
  let count = 0
  for (let i = 0; i < h.length; i++) {
    if (h[i] < threshold) {
      mask[i] = 1
      count++
    }
    if (i % width === width - 1 || i + width >= h.length) continue
    const x = (h[i + 1] - h[i]) * sx,
      y = (h[i + width] - h[i]) * sy
    const bin = Math.floor(((Math.atan2(y, x) + Math.PI) * 12) / Math.PI) % 12
    orientations[bin] += Math.hypot(x, y)
  }
  const diameters: number[] = []
  const stack: number[] = []
  for (let start = 0; start < h.length; start++) {
    if (!mask[start]) continue
    stack.push(start)
    mask[start] = 0
    let size = 0
    while (stack.length) {
      const i = stack.pop()!
      size++
      const x = i % width,
        y = Math.floor(i / width)
      for (let v = Math.max(0, y - 1); v <= Math.min(y + 1, height - 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(x + 1, width - 1); u++) {
          const k = v * width + u
          if (mask[k]) {
            stack.push(k)
            mask[k] = 0
          }
        }
    }
    diameters.push(2 * Math.sqrt(size / (sx * sy * Math.PI)))
  }
  return { area: count / h.length, diameters, orientations }
}

export function structure(set: MaterialSampleSet, a: Samples, b: Samples, threshold: number) {
  const x = extract(set, a, threshold),
    y = extract(set, b, threshold)
  const diameter =
    x.diameters.length && y.diameters.length
      ? qDistance(x.diameters, y.diameters) / Math.min(...set.extentM)
      : x.diameters.length === y.diameters.length
        ? 0
        : 0.25
  const acf: number[] = []
  for (const fraction of [64, 16, 4]) {
    const distance = Math.max(1, Math.round(Math.min(set.width, set.height) / fraction))
    for (const [i, j] of [
      [distance, 0],
      [0, distance],
    ]) {
      acf.push(correlationDistance(pearson(a, a, set.width, i, j), pearson(b, b, set.width, i, j)))
    }
  }
  return {
    area: Math.abs(x.area - y.area),
    diameter,
    orientation: tv(x.orientations, y.orientations),
    autocorrelation: average(acf),
    referenceComponents: x.diameters.length,
    candidateComponents: y.diameters.length,
  }
}

const lights = ['diffuse', 'directional', 'hdri'] as const

function patches(c: MaterialCaptures) {
  const { width, height, mask } = c
  const signal = lights.map((light) => luminance(c[light]))
  const luminances: number[] = [],
    contrasts: number[] = [],
    gradients: number[] = []
  const directional: number[] = [],
    hdri: number[] = []
  for (const n of [16, 32]) {
    for (let y = 0; y <= height - n; y += n) {
      patch: for (let x = 0; x <= width - n; x += n) {
        if (mask) {
          for (let v = y; v < y + n; v++)
            for (let u = x; u < x + n; u++) if (!mask[v * width + u]) continue patch
        }
        const means: number[] = []
        for (let i = 0; i < lights.length; i++) {
          const field = signal[i]
          let sum = 0,
            squared = 0,
            gradient = 0
          const primary = !c.light || c.light === lights[i]
          for (let v = y; v < y + n; v++)
            for (let u = x; u < x + n; u++) {
              const k = v * width + u,
                value = field[k]
              sum += value
              if (primary) {
                squared += value * value
                if (u > x) gradient += Math.abs(value - field[k - 1])
                if (v > y) gradient += Math.abs(value - field[k - width])
              }
            }
          const mean = sum / (n * n)
          means.push(mean)
          if (primary) {
            luminances.push(mean)
            contrasts.push(Math.sqrt(Math.max(0, squared / (n * n) - mean ** 2)))
            gradients.push(gradient / (2 * n * (n - 1)))
          }
        }
        directional.push(means[1] - means[0])
        hdri.push(means[2] - means[0])
      }
    }
  }
  let hits = 0,
    count = 0
  for (let i = 0; i < width * height; i++)
    if (!mask || mask[i]) {
      count++
      if (signal[1][i] >= 0.8) hits++
    }
  return { luminances, contrasts, gradients, directional, hdri, bright: hits / count }
}

export function appearance(a: MaterialCaptures, b: MaterialCaptures) {
  const x = patches(a),
    y = patches(b)
  if (!x.luminances.length || !y.luminances.length) return
  return {
    patchQ: qDistance(x.luminances, y.luminances),
    contrastQ: qDistance(x.contrasts, y.contrasts),
    gradientQ: qDistance(x.gradients, y.gradients),
    lightQ: average([qDistance(x.directional, y.directional), qDistance(x.hdri, y.hdri)]),
    bright: Math.abs(x.bright - y.bright),
  }
}
