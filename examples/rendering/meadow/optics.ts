import type { Pose } from './camera'

// The sky has no parallax. A walk at a constant gaze can reuse its pixels,
// but camera history needs equal position and orientation to skip reprojection.
// Projection and output extent are fixed during the lifetime of this view.
export function optics() {
  let previous: Pose | undefined
  let generation = 0,
    turning = false
  return (pose: Pose) => {
    const last = previous
    const direction = last !== undefined && pose.yaw === last.yaw && pose.pitch === last.pitch
    const fixed = direction && pose.x === last.x && pose.z === last.z && pose.height === last.height
    // During a continuous turn, shade only the sky visible through the depth
    // test. Refresh the native dome once, when the new direction has settled.
    const cache = !last || direction
    if (cache && turning) generation++
    turning = !cache
    previous = { ...pose }
    return { generation, cache: Number(cache), fixed: Number(fixed) }
  }
}
export type LensState = ReturnType<ReturnType<typeof optics>>
