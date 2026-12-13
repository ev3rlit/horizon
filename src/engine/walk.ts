import { trailLine, type Trail } from './trail.js'
import { clamp, FlyCamera, mix } from './time.js'
import type { Pose } from './world.js'

type Point = [number, number]
type Elevation = (x: number, z: number) => number

// Author in metres along the map, not in segment or control-point
// indices. The distance is independent of how the artist spaces knots
// and of the current render resolution.
export function trailGuide(trail: Trail) {
  const points = trailLine(trail)
  const stations = new Float64Array(points.length)
  for (let i = 1; i < points.length; i++) {
    const [x, z] = points[i - 1],
      [u, v] = points[i]
    stations[i] = stations[i - 1] + Math.hypot(x - u, z - v)
  }
  const length = stations[points.length - 1]
  function point(metres: number): Point {
    if (!Number.isFinite(metres)) throw new RangeError('길 위의 거리를 확인하세요.')
    const distance = clamp(metres, 0, length)
    let a = 0,
      b = points.length - 1
    while (b - a > 1) {
      const k = (a + b) >>> 1
      if (stations[k] < distance) a = k
      else b = k
    }
    const t = (distance - stations[a]) / Math.max(1e-12, stations[b] - stations[a])
    return [mix(points[a][0], points[b][0], t), mix(points[a][1], points[b][1], t)]
  }
  function nearest(x: number, z: number) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('길 위의 좌표를 확인하세요.')
    let distance = Infinity,
      station = 0
    for (let i = 1; i < points.length; i++) {
      const [u, v] = points[i - 1],
        dx = points[i][0] - u,
        dz = points[i][1] - v
      const t = clamp(((x - u) * dx + (z - v) * dz) / Math.max(1e-15, dx * dx + dz * dz))
      const d = (x - u - t * dx) ** 2 + (z - v - t * dz) ** 2
      if (d < distance) {
        station = mix(stations[i - 1], stations[i], t)
        distance = d
      }
    }
    return { station, distance: Math.sqrt(distance) }
  }
  function pose(
    metres: number,
    floor: Elevation,
    options: { height?: number; fov?: number; reverse?: boolean } = {},
  ): Pose {
    const { height = 1.7, fov = 40, reverse = false } = options
    if (![height, fov].every(Number.isFinite) || height < 1 || height > 4000 || fov < 10 || fov > 110)
      throw new RangeError('시점의 높이 또는 화각을 확인하세요.')
    const d = clamp(metres, 0, length)
    const [x, z] = point(d),
      y = floor(x, z) + height
    // A short view chord anticipates bends. Contract the chord if its
    // two ends meet at a switchback. A last-segment fallback also handles
    // a reversal at the very last point.
    const sign = reverse ? -1 : 1
    let dx = 0,
      dz = 0,
      grade = 0
    for (const advance of [15, 6, 1, 0.08]) {
      const [a, b] = point(d - sign * advance * 0.24)
      const [u, v] = point(d + sign * advance)
      dx = u - a
      dz = v - b
      const span = Math.hypot(dx, dz)
      if (span > 0.001) {
        grade = (floor(u, v) - floor(a, b)) / span
        break
      }
    }
    if (Math.hypot(dx, dz) <= 0.001) dz = -sign
    const scale = 90 / Math.hypot(dx, dz)
    // Keep some horizon in a descent. Never tilt to follow every rock.
    const pitch = clamp(0.04 + grade * 0.31, -0.15, 0.18)
    return { eye: [x, y, z], target: [x + dx * scale, y + 90 * pitch, z + dz * scale], fov }
  }
  return { length, points, stations, point, nearest, pose }
}

// Keep the operator's look offset in the moving frame of the path.
// Evaluating the guide at an absolute station avoids drift across bends
// and makes a forward step reversible, including across the yaw seam.
export function trailWalker(
  guide: ReturnType<typeof trailGuide>,
  floor: Elevation,
  metres: number,
  reverse = false,
  clearance = 1.7,
) {
  let station = clamp(metres, 0, guide.length)
  const pose = (at: number) => guide.pose(at, floor, { reverse, height: clearance })
  const camera = new FlyCamera(pose(station))
  camera.follow(floor, clearance)
  let yaw = camera.yaw,
    pitch = camera.pitch
  return {
    camera,
    get location() {
      return { station, reverse, length: guide.length }
    },
    advance(metres: number, rise = 0) {
      if (!Number.isFinite(metres) || !Number.isFinite(rise))
        throw new RangeError('이동량을 확인하세요.')
      station = clamp(station + (reverse ? -metres : metres), 0, guide.length)
      const next = new FlyCamera(pose(station))
      const turn = next.yaw - yaw
      camera.yaw += Math.atan2(Math.sin(turn), Math.cos(turn))
      camera.pitch = clamp(camera.pitch + next.pitch - pitch, -1.56, 1.56)
      yaw = next.yaw
      pitch = next.pitch
      camera.eye[0] = next.eye[0]
      camera.eye[2] = next.eye[2]
      camera.follow(floor, (camera.clearance ?? clearance) + rise)
    },
  }
}
