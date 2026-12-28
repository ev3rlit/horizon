import { lookAt, type Camera, type Vec3 } from '@everlight/rendering/host'
import type { DriveState } from '@everlight/procedural-world/runtime'
import type { Landscape } from '@everlight/procedural-world/terrain'
export const views = {
  follow: '추적',
  eye: '운전석',
  shoulder: '갓길',
  vista: '전망',
  bend: '굽이',
  yard: '정비소',
} as const
export type Shot = keyof typeof views
export function camera(land: Landscape, state: DriveState, shot: Shot, sunset: boolean): Camera {
  const [x, y, z] = state.carOrigin,
    f = Math.sin(state.yawRad),
    c = Math.cos(state.yawRad)
  const at = (t: number, h: number, s: number): Vec3 => [
    x + t * c + s * f,
    y + h + s * state.body.pitch,
    z + t * f - s * c,
  ]
  let eye = at(-2.45, 2.48, -8.6),
    target = at(0, 1.35, 3.8),
    fov = 41
  if (shot === 'eye') {
    eye = at(-0.42, 1.57, 2.8)
    target = at(-0.42, 1.14, 25)
    fov = 52
  }
  if (shot === 'shoulder') {
    const p = land.main.point(323, 6.75)
    eye = [p.x, land.height(p.x, p.z) + 0.68, p.z]
    target = [x, y + 0.74, z]
    fov = 43
  }
  if (shot === 'vista') {
    eye = [-184, land.height(-184, 690) + 94, 690]
    target = [65, 37, 32]
    fov = 42
  }
  if (shot === 'bend') {
    const p = land.main.at(land.junctionS)
    eye = [-32, 147, p.z + 142]
    target = [p.x, 46, p.z]
    fov = 39
  }
  if (shot === 'yard') {
    const [a, b] = land.pad.minXZ
    eye = [a - 17, baseY() + 9, b + 16]
    target = [a + 53, baseY() + 3, b + 30]
    fov = 39
  }
  function baseY() {
    return land.pad.y
  }
  eye = [eye[0], Math.max(eye[1], land.height(eye[0], eye[2]) + 0.28), eye[2]]
  return {
    position: eye,
    rotation: lookAt(eye, target),
    near: 0.085,
    fov: (fov * Math.PI) / 180,
    aperture: 8,
    shutter: 1 / (sunset ? 69 : 335),
    iso: 100,
  }
}
