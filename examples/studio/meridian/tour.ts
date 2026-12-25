import { floorAt, views } from './world'
// Short, unforced dolly moves, always over a walkable surface. A visitor
// may take control in any shot without falling through the scenery.
const shots = [
  [views[0], [2.69, 0, 1.85, 0.023, 0.217]],
  [
    [-13.03, 0, 16.66, 0.614, -0.136],
    [-11.12, 0, 21.58, 0.678, 0.096],
  ],
  [
    [-6.9, 0, 36.25, 0.951, 0.036],
    [-3.79, 0, 35.96, 0.882, 0.039],
  ],
  [
    [5.86, 0, 39.11, 0.66, -0.144],
    [7.31, 0, 39.34, 0.545, -0.205],
  ],
  [[-7, 0, 221, 2.78, 0.252], views[2]],
  [[100.72, 22, 90.51, -0.24, -0.047], views[1]],
  [
    [28, 0, -261, -2.797, 0.303],
    [62, 0, -294, -2.82, 0.324],
  ],
  [[263, 0, -444, -2.068, 0.329], views[4]],
]
export const shotSeconds = 5
export const tourSeconds = shots.length * shotSeconds
export function tourPose(elapsed: number) {
  const t = Math.max(0, Math.min(elapsed, tourSeconds)) / shotSeconds
  const idx = Math.min(shots.length - 1, Math.floor(t))
  const [a, b] = shots[idx]
  const u = t - idx
  const v = u * 0.68 + 0.32 * (u * u * (3 - 2 * u))
  const pose = a.map((val, i) => val + (b[i] - val) * v)
  pose[1] = floorAt(pose[0], pose[2], pose[1])
  return pose
}
