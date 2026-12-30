import { strideSpan, takeoff } from './athletics.js'
import { biteTime, feedingRig, mouthAtContact, nourishment, stature } from './feeding.js'
import { tau, smooth, mix, height } from './savanna.js'
const { sin, cos, exp, min, max, hypot, atan2 } = Math
export const spin = { seconds: 1.65, turns: 6 }
export function game({ stride, scale, heights, rig, abilities }, settings = spin, food) {
  // A row is a reachable state of the compiled ability rules.
  let row = 0
  const sizeAt = (t) => stature(rig, t)
  const can = (name) => abilities.edges[name][row] >= 0
  function use(name) {
    if (!can(name)) return false
    row = abilities.edges[name][row]
    return true
  }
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
    progress = 1
  let meal,
    missedUntil = 0,
    growth,
    framedAge = 0,
    frameFrom = 0
  function ageAt(at) {
    return growth ? mix(growth.from, growth.to, smooth((at - growth.start) / nourishment.duration)) : age
  }
  let leap,
    jumpCount = 0
  function jump() {
    if (!use('jump')) return
    fadeMeal()
    leap = { start: time, sample: takeoff(jumpCount++, sizeAt(age)) }
  }
  function eat() {
    if (!can('graze') || !food) return
    // The previous swallow can still be changing the reach at the next bite.
    const aim = food.find(feedingRig(rig, ageAt(time + biteTime)), x, z, direction, time)
    if (!aim) {
      missedUntil = time + 1
      return
    }
    use('graze')
    missedUntil = 0
    meal = { ...aim, start: time, bitten: false, stop: null }
  }
  function cancel() {
    if (use('interrupt')) fadeMeal()
  }
  function fadeMeal() {
    if (meal && meal.stop === null) meal.stop = time
  }
  function bite(at) {
    meal.bitten = food.bite(meal, mouthAtContact(meal), at)
    if (!meal.bitten) {
      cancel()
      missedUntil = time + 1
    } else {
      use('bite')
      if (age < 1)
        growth = {
          from: ageAt(at),
          to: abilities.targets[row],
          start: at + nourishment.delay,
        }
    }
  }
  function advanceMeal() {
    food?.grow(time)
    if (!meal) return
    const t = (meal.stop ?? time) - meal.start
    const fade = meal.stop === null ? 1 : 1 - smooth((time - meal.stop) / (leap ? 0.13 : 0.28))
    if (t >= 3.08 || !fade) {
      use('release')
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
    if (!use('evolve')) return
    fadeMeal()
    growth = undefined
    from = age
    frameFrom = framedAge
    base = rotation % tau
    lastLift = lift
    progress = 0
  }
  function update(dt, { horizontal, vertical, sprint, yaw, pitch, zoom, aspect }) {
    time += dt
    if (meal && can('bite') && time >= meal.start + biteTime) bite(meal.start + biteTime)
    const spinning = progress < 1
    progress = min(1, progress + dt / settings.seconds)
    const k = smooth(progress)
    lift = lastLift * (1 - k) + (1 - lastLift * (1 - k)) * sin(progress * Math.PI)
    const power = lift
    if (spinning) {
      age = mix(from, abilities.targets[row], k)
      framedAge = mix(frameFrom, abilities.targets[row], k)
      if (progress === 1) use('settle')
    } else if (growth) {
      age = ageAt(time)
      if (time >= growth.start + nourishment.duration) {
        age = growth.to
        growth = undefined
        if (age === 1) use('mature')
      }
    }
    const growing = Boolean(abilities.adults[row])
    rotation = base * (1 - k) + (growing ? 1 : -1) * settings.turns * tau * k
    if (progress === 1) rotation = 0
    const size = sizeAt(age)
    const feeding = advanceMeal()
    const stopped = feeding && meal.stop === null
    const amount = stopped ? 0 : min(1, hypot(horizontal, vertical))
    const airborne = leap?.airborne
    if (amount > 0.02) {
      const target = yaw + atan2(-horizontal, -vertical)
      direction +=
        atan2(sin(target - direction), cos(target - direction)) * (1 - exp(-dt * (airborne ? 2.8 : 15)))
    }
    walking += (amount - walking) * (1 - exp(-dt * (airborne ? 0.55 : 15)))
    running += (Number(sprint && amount > 0.02) - running) * (1 - exp(-dt * (airborne ? 0.7 : 8)))
    const frequency = mix(1.64, 1.87 - 0.37 * age, running)
    const distancePerCycle = mix(stride * 1.75, strideSpan(age), running)
    const speed = stopped ? 0 : walking * frequency * distancePerCycle * size
    phase = (phase + frequency * dt * min(1, walking * 3)) % 1
    x -= sin(direction) * speed * dt
    z -= cos(direction) * speed * dt
    const ground = height(x, z)
    const jump = leap?.sample(time - leap.start, ground)
    if (leap && !jump) {
      use('land')
      leap = undefined
    } else if (jump) leap.airborne = jump.rise > 0
    const rise = power * size * 0.31 + (jump?.rise ?? 0)
    // Keep the horizon and hooves still as the neck rises. Reframe on
    // the next step or reach so the same tree stays a visual yardstick.
    if (!spinning && (amount > 0.02 || (stopped && !meal.bitten))) {
      framedAge = mix(framedAge, age, 1 - exp(-dt * 4.6))
    }
    const h = mix(heights[0], heights[1], (sizeAt(framedAge) - 1) / (scale - 1)),
      focal = 2.26
    const distance =
      focal *
      (h * (0.925 - 0.128 * framedAge + 0.085 * power) + 0.38 * (jump?.rise ?? 0)) *
      zoom *
      max(1, 0.57 / aspect)
    // Look over a crest between the camera and the hooves.
    for (const f of [0.4, 0.7, 1]) {
      const d = f * distance
      const crest = height(x + d * sin(yaw), z + d * cos(yaw)) - ground
      pitch = max(pitch, Math.atan((crest + h * 0.08) / d) - 0.065)
    }
    const center = [x, ground + 0.5 * h + rise * (jump ? 0.49 : 0.44), z]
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
      jump,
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
  return { evolve, update, eat, cancel, jump }
}
