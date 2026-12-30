import { tau, smooth, mix, height } from './savanna.js'
const { sin, cos, exp, min, max, hypot, atan2 } = Math
export const spin = { seconds: 1.65, turns: 6 }
export function game({ stride, scale, heights }, settings = spin) {
  let x = 0,
    z = 0,
    direction = 2.81,
    phase = 0,
    walking = 0,
    running = 0
  let lift = 0,
    lastLift = 0,
    time = 0,
    age = 0,
    from = 0,
    base = 0,
    rotation = 0,
    progress = 1,
    growing = false
  function evolve() {
    from = age
    growing = !growing
    base = rotation % tau
    lastLift = lift
    progress = 0
  }
  function update(dt, { horizontal, vertical, sprint, yaw, pitch, zoom, aspect }) {
    time += dt
    progress = min(1, progress + dt / settings.seconds)
    const k = smooth(progress)
    lift = lastLift * (1 - k) + (1 - lastLift * (1 - k)) * sin(progress * Math.PI)
    const power = lift
    age = mix(from, Number(growing), k)
    rotation = base * (1 - k) + (growing ? 1 : -1) * settings.turns * tau * k
    if (progress === 1) rotation = 0
    const size = mix(1, scale, age)
    const amount = min(1, hypot(horizontal, vertical))
    if (amount > 0.02) {
      const target = yaw + atan2(-horizontal, -vertical)
      direction += atan2(sin(target - direction), cos(target - direction)) * (1 - exp(-dt * 15))
    }
    walking += (amount - walking) * (1 - exp(-dt * 15))
    running += (Number(sprint && amount > 0.02) - running) * (1 - exp(-dt * 8))
    const frequency = 1.64 + running * 1.14
    const speed = walking * frequency * stride * size * (1.75 + 0.84 * running)
    phase = (phase + frequency * dt * min(1, walking * 3)) % 1
    x -= sin(direction) * speed * dt
    z -= cos(direction) * speed * dt
    const rise = power * size * 0.31 + running * size * 0.045 * (1 - cos(phase * tau * 2))
    const ground = height(x, z)
    const h = mix(heights[0], heights[1], age),
      focal = 2.26
    const distance = focal * h * (0.925 - 0.128 * age + 0.085 * power) * zoom * max(1, 0.57 / aspect)
    // Look over a crest between the camera and the hooves.
    for (const f of [0.4, 0.7, 1]) {
      const d = f * distance
      const crest = height(x + d * sin(yaw), z + d * cos(yaw)) - ground
      pitch = max(pitch, Math.atan((crest + h * 0.08) / d) - 0.065)
    }
    const center = [x, ground + 0.5 * h + rise * 0.44, z]
    const feet = ((center[1] - ground) * cos(pitch) * focal) / (2 * distance)
    return {
      age,
      progress,
      growing,
      phase,
      walking,
      running,
      time,
      feet,
      center,
      position: [x, ground + rise, z],
      angle: direction + rotation,
      distance,
      yaw,
      pitch,
      focal,
      speed,
    }
  }
  return { evolve, update }
}
