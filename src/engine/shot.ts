import type { World, Pose } from './world.js'
import { clamp } from './time.js'

export const fps = 24
export function timecode(time: number) {
  const frames = Math.round(time * fps)
  return [Math.floor(frames / (60 * fps)), Math.floor(frames / fps) % 60, frames % fps]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
export function setKey(track: World['camera'], seconds: number, pose: Pose) {
  if (
    !Number.isFinite(seconds) ||
    ![...pose.eye, ...pose.target].every((n) => Number.isFinite(n) && Math.abs(n) <= 50000)
  )
    throw new Error('Camera is outside the supported 50 km range.')
  if (
    !Number.isFinite(pose.fov) ||
    pose.fov < 10 ||
    pose.fov > 110 ||
    Math.hypot(...pose.eye.map((v, i) => v - pose.target[i])) < 0.01
  )
    throw new Error('Invalid lens or focus point.')
  const end = track.at(-1)!.at
  const at = clamp(Math.round(seconds * fps) / fps, 0, end)
  const nearest = track.findIndex((k) => Math.abs(k.at - at) < 0.5 / fps)
  const key = { ...structuredClone(pose), at: nearest < 0 ? at : track[nearest].at }
  if (nearest >= 0) track[nearest] = key
  else {
    if (track.length >= 64) throw new Error('A shot supports up to 64 keys.')
    track.push(key)
    track.sort((a, b) => a.at - b.at)
  }
  return key.at
}

export function frameTime(frame: number, rate = fps) {
  if (!Number.isSafeInteger(frame) || frame < 0 || !Number.isFinite(rate) || rate <= 0)
    throw new RangeError('프레임은 0 이상의 정수, 재생률은 양수여야 합니다.')
  return frame / rate
}
