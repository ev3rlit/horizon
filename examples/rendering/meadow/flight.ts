import { vantage } from './camera'
import { extent, wrap, type Land } from './land'

// One continuous flight. The guide is parameterised by horizontal arc length
// so changing the render rate does not change the path or the flight speed.
const speed = 33
const origin = vantage(6)
const phase = (4 * Math.PI) / extent
const track = (s: number) => origin.x + 33 * Math.sin(phase * s) + 22 * (1 - Math.cos(2 * phase * s))
const cyclic = (s: number) => ((s % extent) + extent) % extent
export function flight(land: Land) {
  const profile = new Float64Array(extent),
    arc = new Float64Array(extent + 1)
  for (let i = 0; i < extent; i++) {
    profile[i] = land.height(track(i), origin.z + i) + 3.2
    arc[i + 1] = arc[i] + Math.hypot(1, track(i + 1) - track(i))
  }
  // Crown heights come from the same stand declaration as the renderer.
  for (let at = 0; at < land.trees.length; at += 4) {
    const x = land.trees[at],
      z = land.trees[at + 1],
      h = land.trees[at + 2]
    if (Math.abs(wrap(x - track(z - origin.z))) > 20) continue
    const radius = h * 0.54 + 1.4
    const top = land.height(x, z) + h + 3.2
    for (let i = Math.floor(z - origin.z - radius); i <= z - origin.z + radius; i++) {
      if (Math.hypot(wrap(x - track(i)), z - origin.z - i) > radius) continue
      profile[cyclic(i)] = Math.max(profile[cyclic(i)], top)
    }
  }
  // Smooth the upper envelope rather than following every bump in the ground.
  // A quadratic support function starts the climb before the first branches.
  const safe = Float64Array.from(profile, (top, i) => {
    for (let j = -130; j <= 130; j++) top = Math.max(top, profile[cyclic(i + j)] - 0.0043 * j * j)
    return top
  })
  const smooth = Float64Array.from(safe, (_, i) => {
    let sum = 0
    for (let j = -13; j <= 13; j++) sum += safe[cyclic(i + j)] * (14 - Math.abs(j))
    return sum / 196
  })
  const elevation = (d: number) => {
    const n = Math.floor(d),
      w = d - n
    return smooth[cyclic(n)] * (1 - w) + smooth[cyclic(n + 1)] * w
  }
  return (seconds: number) => {
    const distance = (seconds * speed) % arc[extent]
    let a = 0,
      b = extent
    while (b - a > 1) {
      const m = (a + b) >>> 1
      if (arc[m] < distance) a = m
      else b = m
    }
    const s =
      a +
      (distance - arc[a]) / (arc[a + 1] - arc[a]) +
      Math.floor((seconds * speed) / arc[extent]) * extent
    const x = track(s),
      z = origin.z + s
    const eye = elevation(s)
    const height = Math.max(1.63, eye - land.height(x, z))
    const yaw = Math.atan((track(s + 28) - track(s - 5)) / 33)
    const pitch = Math.atan((elevation(s + 54) - elevation(s - 4)) / 58) * 0.47 - 0.144
    return { x, z, height, yaw, pitch }
  }
}
