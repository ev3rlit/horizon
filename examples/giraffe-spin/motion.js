import { biteTime, feedingRig, nourishment } from './feeding.js'
import { tau, smooth, mix, height } from './savanna.js'
const { sin, cos, exp, min, max, hypot, atan2 } = Math
export const spin = { seconds: 1.65, turns: 6 }
export function game({ stride, scale, heights, rig }, settings = spin, food) {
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
  let meal,
    missedUntil = 0,
    growth,
    framedAge = 0,
    frameFrom = 0
  function ageAt(at) {
    return growth ? mix(growth.from, growth.to, smooth((at - growth.start) / nourishment.duration)) : age
  }
  function eat() {
    if (meal || progress < 1 || !food) return
    // The previous swallow can still be changing the reach at the next bite.
    const aim = food.find(feedingRig(rig, ageAt(time + biteTime)), x, z, direction, time)
    if (!aim) {
      missedUntil = time + 1
      return
    }
    missedUntil = 0
    meal = { ...aim, start: time, bitten: false, stop: null }
  }
  function cancel() {
    if (meal && meal.stop === null) meal.stop = time
  }
  function bite(mouth) {
    if (
      !meal ||
      meal.bitten ||
      meal.stop !== null ||
      time < meal.start + biteTime ||
      time > meal.start + biteTime + 0.19
    )
      return
    meal.bitten = food.bite(meal, mouth, time)
    if (!meal.bitten) {
      cancel()
      missedUntil = time + 1
    } else if (age < 1) {
      growth = {
        from: age,
        to: min(1, (growth?.to ?? age) + nourishment.gain),
        start: time + nourishment.delay,
      }
    }
  }
  function advanceMeal() {
    food?.grow(time)
    if (!meal) return
    const t = (meal.stop ?? time) - meal.start
    const fade = meal.stop === null ? 1 : 1 - smooth((time - meal.stop) / 0.28)
    if (t >= 3.08 || !fade) {
      meal = undefined
      return
    }
    if (meal.stop === null) direction = meal.direction + meal.turn * smooth(t / 0.61)
    const weight =
      smooth((t - 0.26) / (biteTime - 0.26)) * (1 - smooth((t - biteTime - 0.19) / 1.02)) * fade
    const chewTime = max(0, t - biteTime)
    const sprig = meal.bitten ? (1 - smooth((chewTime - 0.39) / 1.34)) * fade : 0
    const chew = sprig * (0.5 - 0.5 * cos(chewTime * 14))
    const { leaves, pose, target, bitten } = meal
    return { leaves, pose, rig: feedingRig(rig, age), target, weight, chew, sprig, bitten }
  }
  function evolve() {
    cancel()
    growth = undefined
    from = age
    frameFrom = framedAge
    growing = !growing
    base = rotation % tau
    lastLift = lift
    progress = 0
  }
  function update(dt, { horizontal, vertical, sprint, yaw, pitch, zoom, aspect }) {
    time += dt
    const spinning = progress < 1
    progress = min(1, progress + dt / settings.seconds)
    const k = smooth(progress)
    lift = lastLift * (1 - k) + (1 - lastLift * (1 - k)) * sin(progress * Math.PI)
    const power = lift
    if (spinning) {
      age = mix(from, Number(growing), k)
      framedAge = mix(frameFrom, Number(growing), k)
    } else if (growth) {
      age = ageAt(time)
      if (age === growth.to) {
        growth = undefined
        growing = age === 1
      }
    }
    rotation = base * (1 - k) + (growing ? 1 : -1) * settings.turns * tau * k
    if (progress === 1) rotation = 0
    const size = mix(1, scale, age)
    const feeding = advanceMeal()
    const stopped = feeding && meal.stop === null
    const amount = stopped ? 0 : min(1, hypot(horizontal, vertical))
    if (amount > 0.02) {
      const target = yaw + atan2(-horizontal, -vertical)
      direction += atan2(sin(target - direction), cos(target - direction)) * (1 - exp(-dt * 15))
    }
    walking += (amount - walking) * (1 - exp(-dt * 15))
    running += (Number(sprint && amount > 0.02) - running) * (1 - exp(-dt * 8))
    const frequency = 1.64 + running * 1.14
    const speed = stopped ? 0 : walking * frequency * stride * size * (1.75 + 0.84 * running)
    phase = (phase + frequency * dt * min(1, walking * 3)) % 1
    x -= sin(direction) * speed * dt
    z -= cos(direction) * speed * dt
    const rise = power * size * 0.31 + running * size * 0.045 * (1 - cos(phase * tau * 2))
    const ground = height(x, z)
    // Keep the horizon and hooves still as the neck rises. Reframe on
    // the next step or reach so the same tree stays a visual yardstick.
    if (!spinning && (amount > 0.02 || (stopped && !meal.bitten))) {
      framedAge = mix(framedAge, age, 1 - exp(-dt * 4.6))
    }
    const h = mix(heights[0], heights[1], framedAge),
      focal = 2.26
    const distance =
      focal * h * (0.925 - 0.128 * framedAge + 0.085 * power) * zoom * max(1, 0.57 / aspect)
    // Look over a crest between the camera and the hooves.
    for (const f of [0.4, 0.7, 1]) {
      const d = f * distance
      const crest = height(x + d * sin(yaw), z + d * cos(yaw)) - ground
      pitch = max(pitch, Math.atan((crest + h * 0.08) / d) - 0.065)
    }
    const center = [x, ground + 0.5 * h + rise * 0.44, z]
    if (feeding) {
      const { weight, target, leaves } = feeding
      center[0] = mix(x, target[0], 0.22 * weight)
      center[2] = mix(z, target[2], 0.22 * weight)
      if (!leaves) {
        center[1] -= 0.15 * h * weight
        pitch += 0.13 * weight
      } else center[1] += max(0, target[1] - ground - h * 0.76) * weight * 0.68
    }
    const feet = ((center[1] - ground) * cos(pitch) * focal) / (2 * distance)
    return {
      age,
      feeding,
      eatLabel:
        time < missedUntil
          ? '멀어요'
          : feeding?.bitten
            ? '냠냠'
            : feeding
              ? feeding.leaves
                ? '나뭇잎'
                : '풀 뜯기'
              : '먹기',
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
  return { evolve, update, eat, cancel, bite }
}
