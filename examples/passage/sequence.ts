import { ride } from './bike'
import { arrive, follow, startTime, type Point } from './walk'

const landing = follow(arrive(), () => 8)
const mount = (time: number): Shot => {
  const { position, target, fov } = ride(time)
  return [time, position, position, target, target, (fov * 180) / Math.PI]
}
type Shot = readonly [
  start: number,
  from: Point,
  to: Point,
  aim: Point,
  endAim: Point,
  verticalDegrees: number,
]
export const duration = startTime
// Metres, Y up. The sea has retreated towards -Z. All shots share a single landscape.
export const shots: readonly Shot[] = [
  [0, [-10, 1.05, -85], [-22, 1.74, -101], [-16, -2.56, -91], [-44, 5.8, -133], 37],
  [25, [-5, 9.42, 8.6], [-0.9, 11.1, 13], [-2.8, 10.52, 0], [2.85, 11.66, -3], 46],
  mount(40),
  mount(45),
  [55, [24, 3, -134], [45, 4.4, -145], [51, 37, -188], [68, 51, -191], 53],
  [65, [-184, 176, 89], [-127, 103, 10], [-5, 0, -163], [40, 26, -389], 45],
  [85, [-1.7, 9.61, 6.3], [4, 13.1, 20], [1, 10.27, -1], [5.6, 14.1, -23], 45],
  [108, [4, 13.1, 20], landing.position, [5.6, 14.1, -23], landing.target, 45],
]
const lerp = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
export const aboard = (time: number) => time >= 40 && time < 55
export function sample(seconds: number, mounted = ride) {
  const time = Math.max(0, Math.min(duration, seconds))
  const index = shots.findLastIndex((s) => s[0] <= time)
  if (aboard(time)) return { index, time, ...mounted(time) }
  const [start, a, b, c, d, fov] = shots[index]
  const t = (time - start) / ((shots[index + 1]?.[0] ?? duration) - start)
  const ease = t * t * (3 - 2 * t)
  // Come to rest before reversing the dolly. Ease into exactly the walking lens.
  const u = start >= 85 ? ease : t * 0.55 + 0.45 * ease
  return {
    index,
    time,
    position: lerp(a, b, u),
    target: lerp(c, d, u),
    up: [0, 1, 0] as Point,
    fov: ((fov + (start === 108 ? u : 0)) * Math.PI) / 180,
  }
}
