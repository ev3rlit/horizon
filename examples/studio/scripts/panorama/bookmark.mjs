// This module is also bundled into the standalone file. It only uses
// engine math. World validation happens on input and on round-trip test.
import { FlyCamera } from '../../../../packages/engine/src/time.ts'
import { bearing } from './sphere.mjs'

export function newView(world, mark, angles) {
  const { yaw, pitch, fov } = angles
  const camera = new FlyCamera(mark)
  Object.assign(camera, { yaw, pitch, fov })
  const { eye, target } = camera.pose()
  const list = world.bookmarks ?? []
  if (list.length >= 64)
    throw Error('북마크가 이미 64개입니다. Studio에서 한 곳을 지우고 다시 촬영하세요.')
  // Preserve focus distance unless the 50 km document limit requires
  // shortening the look vector. Never move the centre of projection.
  let factor = 1
  for (let i = 0; i < 3; i++) {
    const d = target[i] - eye[i]
    if (d !== 0) factor = Math.min(factor, (Math.sign(d) * 50000 - eye[i]) / d)
  }
  const distance = Math.hypot(...target.map((v, i) => v - eye[i]))
  if (!Number.isFinite(factor * distance) || factor * distance < 0.01)
    throw Error('카메라가 좌표 경계에 있습니다. 안쪽을 향해 보세요.')
  if (factor < 1)
    for (let i = 0; i < 3; i++)
      target[i] = Math.min(50000, Math.max(-50000, eye[i] + factor * (target[i] - eye[i])))
  const occupied = new Set(
    [list, world.architecture.features, world.meadows ?? [], world.rocks ?? []].flat().map((o) => o.id),
  )
  let serial = 0
  while (occupied.has('pano-' + ++serial)) {}
  const id = 'pano-' + serial
  const label = '파노라마 ' + serial + ' · ' + bearing(yaw).toFixed(1) + '°'
  const next = { id, label, eye, target, fov, frame: mark.frame, reference: mark.reference }
  const text = JSON.stringify({ ...world, bookmarks: [...list, next] }, null, 2) + '\n'
  if (new TextEncoder().encode(text).byteLength > 1024 * 1024)
    throw Error('월드가 1 MiB를 초과합니다. 월드 데이터를 줄이세요.')
  return { text, id }
}
