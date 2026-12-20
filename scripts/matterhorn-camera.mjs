// Four camera takes in the same world. Cut the camera only. Weather, water
// and vegetation stay on the continuous 24 Hz clock of the playable rail.
import { cameraAt, rad } from 'everlight-engine/core'

function view(at, eye, yaw, pitch, fov) {
  const [x, y, z] = eye
  return {
    at,
    eye,
    target: [
      x + 1000 * Math.sin(rad(yaw)),
      y + 1000 * Math.tan(rad(pitch)),
      z - 1000 * Math.cos(rad(yaw)),
    ],
    fov,
  }
}

// Follow the centreline over the shoulder of the pass. Heights refer to
// the finished ground, including the path cut and residual relief.
const trail = [
  view(0, [4770, 182.956, -1570], -112.8, -4.7, 48),
  view(1.55, [4768.6, 182.933, -1569.25], -113.5, -3.9, 47.5),
  view(3.1, [4767, 182.934, -1568.9], -114, -3, 47),
  view(4.6, [4765.5, 182.838, -1568.3], -114.8, -2.1, 46.2),
  view(6.05, [4764, 182.517, -1568.02], -115.9, -1.4, 45.3),
  view(7.55, [4762.5, 182.222, -1567.67], -116.9, -0.5, 44.6),
  view(9, [4761, 181.938, -1567.5], -117.7, 0.2, 44),
]
export const cuts = [9, 15, 24]
export function take(world, frame) {
  const t = frame / 24
  if (t < cuts[0]) return { frame, pose: cameraAt(trail, t) }
  if (t < cuts[1]) {
    const u = (t - cuts[0]) / (cuts[1] - cuts[0])
    const { eye } = cameraAt(world.camera, t - 4)
    return { frame, pose: view(t, eye, -14 + 11 * u, 6.5 - u, 38) }
  }
  if (t < cuts[2]) return frame
  const u = (t - cuts[2]) / (world.camera.at(-1).at - cuts[2])
  const { eye } = cameraAt(world.camera, t)
  return { frame, pose: view(t, eye, -119.5 - 0.6 * u, 8.95 + u, 21 - 4.25 * u) }
}
