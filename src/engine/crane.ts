import { worldSchema, type Pose, type Vec3, type World } from './world.js'
import { mix } from './time.js'

type Move = {
  seconds: number
  lift?: number
  side?: number
}
function direction({ target, eye }: Pose) {
  const dx = target[0] - eye[0],
    dy = target[1] - eye[1],
    dz = target[2] - eye[2]
  const flat = Math.hypot(dx, dz)
  if (flat < 0.001) throw RangeError('수직 시선의 방위는 정해지지 않습니다. 주시점을 옮겨 주세요.')
  return { yaw: Math.atan2(dx, -dz), pitch: Math.atan2(dy, flat), radius: Math.hypot(dx, dy, dz) }
}
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const v3 = (f: (i: number) => number): Vec3 => [f(0), f(1), f(2)]

// Append a crane move as ordinary, editable camera keys. The first
// added point is on the extrapolated final secant, so the tangent used
// by cameraAt on the preceding segment cannot change. World time keeps
// advancing and bookmarks retain their original times.
export function extendCamera(world: World, to: Pose, { seconds, lift = 0, side = 0 }: Move): World {
  const keys = world.camera
  const a = keys[keys.length - 2],
    b = keys[keys.length - 1]
  if (![seconds, lift, side].every(Number.isFinite) || seconds <= 0 || seconds + b.at > 3600)
    throw RangeError('추가 시간과 높이, 옆으로 이동할 거리를 확인하세요.')
  const count = Math.min(64 - keys.length, Math.max(4, Math.ceil(seconds)))
  if (count < 4) throw RangeError('경로를 잇기 위해 키 네 개 이상이 들어갈 자리가 필요합니다.')
  const h = Math.min(1, seconds / count)
  const run = seconds - h
  const dt = b.at - a.at
  const next = (x: number, y: number) => y + ((y - x) * h) / dt
  const q = {
    eye: v3((i) => next(a.eye[i], b.eye[i])),
    target: v3((i) => next(a.target[i], b.target[i])),
    fov: next(a.fov, b.fov),
    at: b.at + h,
  }
  const out = [...keys, q]
  const prev = direction(b),
    start = direction(q),
    end = direction(to)
  const yaw = Math.atan2(to.eye[0] - b.eye[0], b.eye[2] - to.eye[2])
  const bearing = Math.hypot(to.eye[0] - b.eye[0], b.eye[2] - to.eye[2]) > 0.001 ? yaw : start.yaw
  const bow = [Math.cos(bearing) * side, lift, Math.sin(bearing) * side]
  for (let k = 1; k < count - 1; k++) {
    const u = k / (count - 1)
    const t = u * run
    const s = u * u * (3 - 2 * u)
    const bend = 16 * (u * (1 - u)) ** 2
    // Fade inherited velocity independently of the length of the shot.
    const v = (t * (1 - u) ** 2 * Math.exp(-t / 4)) / h
    const eye = v3((i) => mix(q.eye[i], to.eye[i], s) + (q.eye[i] - b.eye[i]) * v + bow[i] * bend)
    // Interpolating targets across a half turn can aim straight through
    // the eye. Interpolate the shorter yaw arc and positive range instead.
    const heading = start.yaw + wrap(end.yaw - start.yaw) * s + wrap(start.yaw - prev.yaw) * v
    const pitch = mix(start.pitch, end.pitch, s) + (start.pitch - prev.pitch) * v
    if (Math.abs(pitch) >= Math.PI / 2) throw RangeError('추가 구간에서 시선이 수직을 넘습니다.')
    const radius = Math.exp(mix(Math.log(start.radius), Math.log(end.radius), s))
    const horizontal = Math.cos(pitch) * radius
    const target: Vec3 = [
      eye[0] + horizontal * Math.sin(heading),
      eye[1] + radius * Math.sin(pitch),
      eye[2] - horizontal * Math.cos(heading),
    ]
    out.push({ eye, target, at: q.at + t, fov: mix(q.fov, to.fov, s) + (q.fov - b.fov) * v })
  }
  out.push({ at: b.at + seconds, eye: to.eye, target: to.target, fov: to.fov })
  return worldSchema.parse({ ...world, camera: out })
}
