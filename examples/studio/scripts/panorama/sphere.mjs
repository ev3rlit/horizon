// Right handed engine coordinates. Compass headings increase towards +X
// and a heading of 0 points north (-Z). Near the poles keep a tiny north
// component to make the camera's right vector well-defined.
export const lens = 96
const polar = 1e-7
const halfPi = Math.PI / 2
const turn = Math.PI * 2
export const axes = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, -polar],
  [0, -1, -polar],
  [0, 0, 1],
  [0, 0, -1],
]
export function facePose(eye, index) {
  return { eye, target: eye.map((v, k) => v + axes[index][k] * 100), fov: lens }
}
export const bearing = (yaw) => ((((yaw * 360) / turn) % 360) + 360) % 360

// Separable Catmull-Rom. The stitch and the settled viewport both
// resample high-frequency surfaces. Avoid two successive tent filters.
function interpolate(a, b, c, d, t) {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}
function rowAt(data, offset, u) {
  return interpolate(data[offset - 4], data[offset], data[offset + 4], data[offset + 8], u)
}
function cubic(data, at, width, u, v) {
  const s = 4 * width
  const channel = interpolate(
    rowAt(data, at - s, u),
    rowAt(data, at, u),
    rowAt(data, at + s, u),
    rowAt(data, at + s + s, u),
    v,
  )
  return Math.max(0, Math.min(255, channel))
}
function linear(data, at, width, u, v) {
  const bottom = at + 4 * width
  return (
    (data[at] * (1 - u) + data[at + 4] * u) * (1 - v) +
    (data[bottom] * (1 - u) + data[bottom + 4] * u) * v
  )
}

// A 2:1 longitude/latitude raster. +Y is at the top, north at centre.
// Give all six images 3 degrees of overscan on each edge. The weight of
// each contributor tends smoothly to zero before reaching its outer edge.
export function unwrap(images, target, highQuality = true) {
  const n = images[0].width
  const width = target.width,
    height = target.height
  if (
    images.length !== 6 ||
    images.some((p) => p.width !== n || p.height !== n) ||
    n < 64 ||
    width !== height * 2 ||
    !height
  )
    throw Error('파노라마 입력 크기를 확인하세요.')
  const scale = Math.tan((lens * Math.PI) / 360)
  const margin = (1 - 4 / n) * scale
  const sample = highQuality ? cubic : linear
  const offset = (n - 1) / 2,
    focal = n / (2 * scale)
  const row = new Float64Array(width * 2)
  for (let i = 0; i < width; i++) {
    const heading = turn * ((i + 0.5) / width - 0.5)
    row[i * 2] = Math.sin(heading)
    row[i * 2 + 1] = -Math.cos(heading)
  }
  const out = target.data
  const hist = new Uint32Array(256)
  let count = 0,
    sum = 0
  let total, red, green, blue, firstR, firstG, firstB
  // Images are already tone mapped. Reconstruct and feather in display RGB.
  function add(face, forward, right, up, major) {
    if (forward * margin <= major) return
    const u = offset + (focal * right) / forward
    const v = offset - (focal * up) / forward
    const x = Math.floor(u),
      y = Math.floor(v)
    const i = 4 * (x + y * n)
    const dx = u - x,
      dy = v - y
    const data = images[face].data
    const r = sample(data, i, n, dx, dy)
    const g = sample(data, i + 1, n, dx, dy)
    const h = sample(data, i + 2, n, dx, dy)
    const t = (margin - major / forward) / (margin - 1)
    const weight = t * t * (3 - 2 * t)
    if (total === 0) {
      firstR = r
      firstG = g
      firstB = h
    } else {
      const difference = (Math.abs(firstR - r) + Math.abs(firstG - g) + Math.abs(firstB - h)) / 3
      hist[Math.round(difference)]++
      sum += difference
      count++
    }
    total += weight
    red += weight * r
    green += weight * g
    blue += weight * h
  }
  for (let j = 0; j < height; j++) {
    const latitude = halfPi - (Math.PI * (j + 0.5)) / height
    const cosine = Math.cos(latitude),
      y = Math.sin(latitude)
    for (let i = 0; i < width; i++) {
      const x = cosine * row[i * 2],
        z = cosine * row[i * 2 + 1]
      const major = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
      total = red = green = blue = 0
      if (x > 0) add(0, x, z, y, major)
      else add(1, -x, -z, y, major)
      if (y > 0) add(2, y, x, z, major)
      else add(3, -y, x, -z, major)
      if (z > 0) add(4, z, -x, y, major)
      else add(5, -z, x, y, major)
      const k = (j * width + i) * 4
      out[k] = red / total
      out[k + 1] = green / total
      out[k + 2] = blue / total
      out[k + 3] = 255
    }
  }
  let p95 = 0,
    at = hist[0]
  while (at < count * 0.95) at += hist[++p95]
  return { pairs: count, mae: count ? sum / count : 0, p95 }
}

// Re-project a patch of the equirectangular image through a rectilinear
// camera. This also works without a GPU, e.g. in a local file viewer.
export function view(source, target, yaw, pitch, fov, highQuality = true) {
  const { width: w, height: h, data: out } = target
  const { width: n, height: m, data } = source
  const step = (2 * Math.tan((fov * Math.PI) / 360)) / h
  const c = Math.cos(pitch),
    s = Math.sin(pitch)
  const scale = n / turn
  let k = 0
  const phase = n * 0.5 + scale * (yaw % turn)
  for (let j = 0; j < h; j++) {
    const up = (h * 0.5 - 0.5 - j) * step
    const forward = c - up * s,
      y = s + up * c
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5 - w * 0.5) * step
      // A positive vertical viewing angle puts the top of the ray at
      // smaller image rows. Horizontal addressing wraps across due south.
      let u = phase + scale * Math.atan2(x, forward) - 0.5
      u -= Math.floor(u / n) * n
      const v = Math.min(
        m - 1,
        Math.max(0, (m - 1) / 2 - scale * Math.atan2(y, Math.sqrt(forward * forward + x * x))),
      )
      const col = Math.floor(u),
        r = Math.floor(v)
      const a = (r * n + col) * 4,
        b = col + 1 === n ? a + 4 - 4 * n : a + 4
      const dy = r + 1 === m ? 0 : n * 4
      const p = u - col,
        q = v - r
      // The outer texels at the longitude seam and the poles need
      // wrap/clamp addressing, even in the high-quality path.
      if (highQuality && col > 0 && col < n - 2 && r > 0 && r < m - 2) {
        for (let ch = 0; ch < 3; ch++) out[k++] = cubic(data, a + ch, n, p, q)
      } else {
        for (let ch = 0; ch < 3; ch++) {
          const left = data[a + ch] * (1 - q) + data[a + dy + ch] * q
          const right = data[b + ch] * (1 - q) + data[b + dy + ch] * q
          out[k++] = left * (1 - p) + right * p
        }
      }
      out[k++] = 255
    }
  }
}
