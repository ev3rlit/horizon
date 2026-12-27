import datum from '../../../docs/features/procedural-modeling/verification/v3/design/datum.json'
import { lookAt, type Camera } from '../../../packages/rendering/src/host'
import { base, mm, pi, mix, type State, type V } from './parts'
export type Shot = keyof typeof datum.shots
export type Studio = 'studio' | 'outdoor' | 'clay' | 'stripes'
function lens(eye: V, target: V, fov: number, outdoor = false): Camera {
  return {
    position: mm(eye),
    rotation: lookAt(eye, target),
    fov: (fov * pi) / 180,
    near: 0.02,
    aperture: 8,
    shutter: 1 / (outdoor ? 500 : 125),
    iso: 100,
  }
}
export function camera(shot: Shot, style: Studio = 'studio') {
  const [eye, target, fov] = datum.shots[shot]
  if (typeof eye === 'number' || typeof target === 'number' || typeof fov !== 'number')
    throw Error('Invalid shot')
  return lens([eye[0], eye[1], eye[2]], [target[0], target[1], target[2]], fov, style === 'outdoor')
}
export function sweep(i: number) {
  if (!Number.isInteger(i) || i < 0 || i >= datum.sweep.frames) throw Error('Sweep frame')
  const [a, b] = datum.sweep.knots
  const xyz = (j: number): V =>
    [0, 1, 2].map((k) => mix(a[j][k], b[j][k], i / 119)) as [number, number, number]
  return lens(xyz(0), xyz(1), datum.sweep.fovY)
}
export function motion(i: number): { state: State; camera: Camera } {
  const { knots, frames, fovY, rollTurns } = datum.motion
  if (!Number.isInteger(i) || i < 0 || i >= frames) throw Error('Motion frame')
  const k = knots.findIndex((v, j) => j > 0 && v[0] >= i),
    l = knots[k - 1],
    h = knots[k],
    t = (i - l[0]) / (h[0] - l[0])
  const [, r, yaw, pitch, x, y, z, steer, travel, door] = l.map((v, j) =>
    mix(v, h[j], t * t * (3 - 2 * t)),
  )
  const a = (yaw * pi) / 180,
    b = (pitch * pi) / 180
  return {
    state: { ...base, steer, travel, door, revision: i, roll: (rollTurns * 2 * pi * i) / (frames - 1) },
    camera: lens(
      [x + r * Math.cos(b) * Math.sin(a), y + r * Math.sin(b), z + r * Math.cos(b) * Math.cos(a)],
      [x, y, z],
      fovY,
    ),
  }
}
