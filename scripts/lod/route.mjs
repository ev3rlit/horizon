import { lens } from './selection.mjs'

// Hermite -> cubic Bézier. Tangents are in metres per second, so the
// outgoing control vector is exactly dt / 3 times the derivative.
export function segment(keys, i, width, height) {
  if (!Number.isInteger(i) || i < 0 || i + 1 >= keys.length)
    throw new RangeError('경로 구간 번호를 확인하세요.')
  const a = keys[Math.max(i - 1, 0)],
    b = keys[i],
    c = keys[i + 1],
    d = keys[Math.min(keys.length - 1, i + 2)]
  const dt = c.at - b.at
  if (!(dt > 0 && c.at > a.at && d.at > b.at)) throw new RangeError('증가하는 키 시각이 필요합니다.')
  const controls = (p, q, r, s) => [
    q,
    q + ((r - p) * dt) / (3 * (c.at - a.at)),
    r - ((s - q) * dt) / (3 * (d.at - b.at)),
    r,
  ]
  const point = b.eye.map((v, j) => controls(a.eye[j], v, c.eye[j], d.eye[j]))
  const eye = b.eye.map((v, j) => (v + c.eye[j]) / 2)
  let radius = 0
  for (let k = 0; k < 4; k++) {
    radius = Math.max(radius, Math.hypot(...point.map((v, j) => v[k] - eye[j])))
  }
  // The convex hull contains the entire polynomial. The runtime's FOV
  // clamp is monotone. Expand bounds slightly for floating point roundoff.
  const angles = controls(a.fov, b.fov, c.fov, d.fov).map((v) => Math.max(10, Math.min(110, v)))
  const low = Math.min(...angles) - 1e-8,
    high = Math.max(...angles) + 1e-8
  return { eye, radius: radius + 1e-6, projection: lens(width, height, low, high) }
}
