import { vantage } from './camera'
import { extent, type Land } from './land'
import { directory, neighbourhood } from './horizon'

// One continuous flight. The guide is parameterised by horizontal arc length
// so changing the render rate does not change the path or the flight speed.
const speed = 33
const origin = vantage(6)
const phase = (4 * Math.PI) / extent
const track = (s: number) => origin.x + 33 * Math.sin(phase * s) + 22 * (1 - Math.cos(2 * phase * s))
const block = 512
const climb = 130
const blur = 13
const halo = climb + blur

export function flight(land: Land, stands = directory(land.trees)) {
  const arc = new Float64Array(extent + 1)
  for (let i = 0; i < extent; i++) {
    arc[i + 1] = arc[i] + Math.hypot(1, track(i + 1) - track(i))
  }

  // Only the horizontal arc repeats. Build each short section in absolute
  // metres, including enough neighbouring terrain and crown heights for
  // *both* filters. Adjacent sections agree even after a long seek.
  function trace(start: number) {
    const first = start - halo
    const raw = Float64Array.from(
      { length: block + 2 * halo + 1 },
      (_, i) => land.height(track(first + i), origin.z + first + i) + 3.2,
    )
    const pad = 24
    for (let z0 = first - pad; z0 <= first + raw.length + pad; z0 += 32) {
      // The guide moves at most 0.48 m sideways per metre forward.
      // The tallest crown in the survey is narrower than the extra pad.
      neighbourhood(stands, track(z0 + 16), origin.z + z0 + 16, 40, (x, z, h) => {
        const s = z - origin.z
        if (s < z0 || s >= z0 + 32) return
        const radius = h * 0.54 + 1.4
        if (Math.abs(x - track(s)) > radius * 1.5) return
        const top = land.height(x, z) + h + 3.2
        for (
          let i = Math.max(0, Math.ceil(s - first - radius));
          i < raw.length && first + i <= s + radius;
          i++
        ) {
          if (Math.hypot(x - track(first + i), s - first - i) <= radius) raw[i] = Math.max(raw[i], top)
        }
      })
    }
    const safe = Float64Array.from({ length: block + 2 * blur + 1 }, (_, i) => {
      let top = raw[i + climb]
      for (let j = -climb; j <= climb; j++) top = Math.max(top, raw[i + climb + j] - 0.0043 * j * j)
      return top
    })
    return Float64Array.from({ length: block + 1 }, (_, i) => {
      let sum = 0
      for (let j = -blur; j <= blur; j++) sum += safe[i + blur + j] * (blur + 1 - Math.abs(j))
      return sum / (blur + 1) ** 2
    })
  }
  const cache = new Map<number, Float64Array>()
  const elevation = (d: number) => {
    const start = Math.floor(d / block) * block
    let profile = cache.get(start)
    if (!profile) {
      profile = trace(start)
      if (cache.size >= 4) cache.delete(cache.keys().next().value!)
      cache.set(start, profile)
    }
    const i = Math.floor(d) - start,
      w = d - start - i
    return profile[i] * (1 - w) + profile[i + 1] * w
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
