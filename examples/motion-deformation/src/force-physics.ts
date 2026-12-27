import { dynamics, type Particle } from '@everlight/dynamics'
import { secondary } from '@everlight/secondary'
import { cloth, type Cloth } from '@everlight/cloth'
import { geometry } from 'everlight-engine/geometry'
import { field, type Flow } from 'everlight-engine/field'
import { strand, type GuideState } from '@everlight/strands'

export type Transfer = { height: number; speed: number; x?: number; vx?: number; spin?: number }
const point = (y: number, mass: number, speed = 0): Particle => ({
  position: [0, y, 0],
  velocity: [0, speed, 0],
  inverseMass: dynamics.mass(mass),
})
const moveY = (p: Particle, y: number): Particle => ({ ...p, position: [0, y, 0] })
const kickY = (p: Particle, impulse: number) => dynamics.impulse(p, [0, impulse, 0])
const matMass = 0.15
const radialStiffness = 2100
export const membraneRadius = 0.88
const radius = membraneRadius
export const ballRadius = 0.17
const floorLimit = -0.416
const restLength = (tension: number) => radius * (1 - 0.003 * tension)
const potential = (y: number, tension: number) => {
  const l = restLength(tension)
  return (radialStiffness / 2) * ((Math.hypot(radius, y) - l) ** 2 - (radius - l) ** 2)
}

/** One effective membrane mode, with an anchored rim and unilateral coupling to the falling load. */
export function createBounce() {
  let weight = point(2, 1),
    membrane = point(0, matMass)
  let x = 0,
    vx = 0,
    spin = 0,
    held = true,
    elapsed = 0,
    firstContact = -1,
    releaseTime = -1,
    deepest = 0,
    peak = -Infinity,
    exitSpeed = 0,
    contact = false,
    wallHits = 0,
    peakCount = 0,
    secondPeak = -Infinity,
    activeWork = 0,
    bottomed = false,
    leak = false,
    impulse = 0,
    contactX = 0,
    frameImpulse = 0,
    frameContact = false,
    penetration = 0,
    settlingTime = -1,
    stableTicks = 0
  function setState(v: Transfer) {
    weight = point(v.height, 1, v.speed)
    membrane = point(Math.min(0, v.height), matMass)
    x = v.x ?? 0
    vx = v.vx ?? 0
    spin = v.spin ?? 0
    held = false
    contactX = x
    frameImpulse = penetration = stableTicks = 0
    settlingTime = -1
    frameContact = false
    elapsed = deepest = exitSpeed = wallHits = peakCount = activeWork = impulse = 0
    contact = bottomed = leak = false
    firstContact = releaseTime = -1
    peak = secondPeak = -Infinity
  }
  function energy(g: number, tension: number) {
    return (
      g * weight.position[1] +
      weight.velocity[1] ** 2 / 2 +
      (matMass * membrane.velocity[1] ** 2) / 2 +
      potential(membrane.position[1], tension)
    )
  }
  return {
    get height() {
      return weight.position[1]
    },
    get speed() {
      return weight.velocity[1]
    },
    get displacement() {
      return membrane.position[1]
    },
    get held() {
      return held
    },
    get x() {
      return x
    },
    get vx() {
      return vx
    },
    get spin() {
      return spin
    },
    get stats() {
      return {
        elapsed,
        firstContact,
        releaseTime,
        deepest,
        peak,
        secondPeak,
        exitSpeed,
        contact,
        wallHits,
        activeWork,
        bottomed,
        leak,
        impulse,
        contactX,
        frameImpulse,
        frameContact,
        penetration,
        settlingTime,
      }
    },
    setState,
    state(): Transfer {
      return { height: weight.position[1], speed: weight.velocity[1], x, vx, spin }
    },
    reset(height = 2) {
      setState({ height, speed: 0 })
      held = true
    },
    release(height = 2) {
      setState({ height, speed: 0 })
    },
    toss() {
      held = false
      vx = 1.2
    },
    catch() {
      held = true
    },
    step(
      dt: number,
      gravity: number,
      tension: number,
      damping: number,
      elastic = true,
      angle = 0,
      legs = 0,
    ) {
      if (dt <= 0 || held) return
      const a = (angle * Math.PI) / 180,
        g = gravity * Math.cos(a)
      const steps = Math.max(1, Math.ceil(dt * 360)),
        h = dt / steps
      frameImpulse = 0
      frameContact = false
      penetration = 0
      if (!elastic) {
        membrane = point(0, matMass)
        if (weight.position[1] < 0) weight = moveY(weight, 0)
      }
      const before = energy(g, tension),
        work = activeWork
      for (let i = 0; i < steps; i++) {
        elapsed += h
        vx += gravity * Math.sin(a) * h
        const previousX = x
        x += vx * h
        if (Math.abs(x) > 0.66) {
          x = Math.sign(x) * 0.66
          if (Math.abs(vx) > 0.2) wallHits++
          vx = -vx * 0.52
        }
        spin -= (x - previousX) / ballRadius
        const y = membrane.position[1]
        const extension = Math.max(0, 1 - restLength(tension) / Math.hypot(radius, y))
        const drag = 0.9 + 0.13 * damping + (legs === 1 ? 7 : 0)
        const load = dynamics.spring(membrane, [0, 0, 0], extension * radialStiffness, drag)
        const previousSpeed = weight.velocity[1]
        const grav = dynamics.force(dynamics.gravity(weight, [0, -g, 0]))
        const next = dynamics.step([weight, membrane], [grav, dynamics.force(load)], [], h, 1, 1).points
        weight = next[0]
        if (elastic) membrane = next[1]
        const oldContact = contact
        contact = weight.position[1] <= membrane.position[1] + 1e-9
        if (contact) {
          frameContact = true
          contactX = x
          if (firstContact < 0) firstContact = elapsed
          const inverse = elastic ? membrane.inverseMass : 0
          const correction = (membrane.position[1] - weight.position[1]) / (1 + inverse)
          weight = moveY(weight, weight.position[1] + correction)
          if (elastic) membrane = moveY(membrane, membrane.position[1] - correction * inverse)
          const closing = membrane.velocity[1] - weight.velocity[1]
          const restitution = !elastic && closing > 0.1 ? 0.76 : 0
          const j = (Math.max(0, closing) * (1 + restitution)) / (1 + inverse)
          weight = kickY(weight, j)
          if (elastic) membrane = kickY(membrane, -j)
          impulse += j
          frameImpulse += j
          if (
            legs === 2 &&
            activeWork === 0 &&
            weight.velocity[1] > 0.25 &&
            weight.position[1] > -0.085
          ) {
            // The two feet push in opposite directions on the load and support.
            const pre = energy(g, tension),
              push = 0.41
            weight = kickY(weight, push)
            if (elastic) membrane = kickY(membrane, -push)
            frameImpulse += push
            activeWork = energy(g, tension) - pre
          }
        }
        if (oldContact && !contact && releaseTime < 0) {
          releaseTime = elapsed
          exitSpeed = weight.velocity[1]
        }
        if (
          firstContact >= 0 &&
          previousSpeed > 0 &&
          weight.velocity[1] <= 0 &&
          weight.position[1] > 0.002
        ) {
          peakCount++
          if (peakCount === 1) peak = weight.position[1]
          if (peakCount === 2) secondPeak = weight.position[1]
        }
        if (membrane.position[1] < floorLimit) {
          bottomed = true
          membrane = point(floorLimit, matMass)
          if (weight.position[1] < floorLimit)
            weight = point(floorLimit, 1, Math.max(0, weight.velocity[1]))
        }
        penetration = Math.max(penetration, membrane.position[1] - weight.position[1])
        deepest = Math.max(deepest, -membrane.position[1])
        if (weight.position[1] > 2.24) {
          weight = kickY(moveY(weight, 2.24), -1.5 * Math.max(0, weight.velocity[1]))
        }
      }
      stableTicks =
        contact && Math.abs(weight.velocity[1]) < 0.01 && Math.abs(membrane.velocity[1]) < 0.01
          ? stableTicks + 1
          : 0
      if (stableTicks >= 12 && settlingTime < 0) settlingTime = elapsed
      // Compare passive energy at the same gravity and rest length, allowing integration error.
      if (energy(g, tension) > before + activeWork - work + 0.12) leak = true
    },
  }
}

/** Sample an oriented jet in the fabric's material frame. X varies fastest. */
export function windGrid(sample: (x: number, z: number) => number, yaw: number) {
  const n = 13
  const grid = Array.from({ length: n * 2 * n }, (_, i) =>
    sample((i % n) * 0.5 - 3, Math.floor(i / (2 * n)) * 0.5 - 3),
  )
  const channel = (ratio: number) =>
    field.scalar({
      space: 'bind',
      unit: 'm/s',
      clock: 'sim',
      origin: [-3, -3, -3],
      step: [0.5, 6, 0.5],
      size: [n, 2, n],
      values: grid.map((q) => q * ratio),
    })
  return field.vector(channel(Math.sin(yaw)), channel(0), channel(Math.cos(yaw)))
}

function air(speed: number) {
  const axis = (x: number) =>
    field.scalar({
      space: 'bind',
      unit: 'm/s',
      clock: 'sim',
      sampledAt: 0,
      expiresAt: 1,
      origin: [-3, -3, -3],
      step: [6, 6, 6],
      size: [2, 2, 2],
      values: Array(8).fill(x),
    })
  return field.vector(axis(0), axis(0), axis(speed))
}

/** A small structural and shear lattice. Pins are re-applied without preserving released infinite mass. */
export function fabric(width: number, height: number, cols = 5, rows = 6) {
  const n = cols + 1,
    corners: number[] = [],
    panels: number[][] = []
  const positions = Array.from({ length: n * (rows + 1) }, (_, i) => [
    ((i % n) / cols - 0.5) * width,
    (-Math.floor(i / n) * height) / rows,
    0,
  ])
  const edges: { i: number; j: number; rest: number }[] = []
  function link(i: number, j: number) {
    edges.push({ i, j, rest: Math.hypot(...positions[i].map((q, k) => q - positions[j][k])) })
  }
  positions.forEach((_, i) => {
    if (i % n) link(i - 1, i)
    if (i >= n) link(i - n, i)
    if (i >= n && i % n) {
      panels.push([i - n - 1, i - 1, i, i - n])
      corners.push(i - n - 1, i - 1, i, i - n - 1, i, i - n)
      link(i - n - 1, i)
      link(i - n, i - 1)
    }
  })
  const mesh = geometry.create({ key: 'canopy', positions, corners, space: 'bind' })
  const initial = cloth.define(mesh, panels, width * height * 0.39)
  const links = cloth.stretch(edges, 0.00003)
  let state: Cloth = initial
  const pinIndexes = [0, cols]
  let remainder = 0
  function pinned(both: boolean) {
    // Reeling in a loose corner must not teleport it or erase velocities of the
    // other particles. Pull at a bounded speed while the hook is engaged.
    const now = state.particles[cols].position,
      goal = initial.particles[cols].position
    const distance = Math.hypot(...goal.map((x, k) => x - now[k]))
    const ratio = distance > 0.026 ? 0.026 / distance : 1
    remainder = both ? distance * (1 - ratio) : 0
    const right: Particle['position'] =
      ratio === 1
        ? goal
        : [
            now[0] + (goal[0] - now[0]) * ratio,
            now[1] + (goal[1] - now[1]) * ratio,
            now[2] + (goal[2] - now[2]) * ratio,
          ]
    state = cloth.pin(
      pinIndexes
        .slice(0, both ? 2 : 1)
        .map((index) => ({ index, position: index === 0 ? initial.particles[index].position : right })),
      {
        ...state,
        particles: state.particles.map((p, i) =>
          p.inverseMass ? p : { ...p, inverseMass: initial.particles[i].inverseMass },
        ),
      },
    )
  }
  pinned(true)
  return {
    cols,
    rows,
    corners,
    mesh,
    initial,
    get remaining() {
      return remainder
    },
    get points() {
      return state.particles
    },
    reset() {
      state = initial
      pinned(true)
    },
    step(speed: number | Flow, accel: number, both: boolean) {
      pinned(both)
      // cloth.step runs the same fixed 60 Hz tick as the editor.
      const loads = cloth.windLoads(state, typeof speed === 'number' ? air(speed) : speed, {
        clock: 'sim',
        time: 0,
      })
      const total = state.particles.map((p, i) => {
        const gravity = dynamics.gravity(p, [0, -9.81, -accel])
        return dynamics.force([
          gravity[0] + loads[i].value[0],
          gravity[1] + loads[i].value[1],
          gravity[2] + loads[i].value[2],
        ])
      })
      state = cloth.step(state, total, links, 2, 4).cloth
      state = { ...state, particles: state.particles.map((p) => dynamics.damping(p, 1.4, 1 / 60)) }
    },
  }
}

/** Spring-driven twig with a fixed-length tip, and a slack tether with both ends fixed. */
export function nextTwig(p: Particle, speed: number, dt: number, yaw = 0) {
  const next = secondary.springBone(
    p,
    [0.072 * speed * Math.sin(yaw), 0.82, 0.072 * speed * Math.cos(yaw)],
    42,
    3.1,
    dt,
  )
  const projected = secondary.limit({ ...point(0, 1), inverseMass: 0 }, next, 0.82, dt).b
  return { ...projected, velocity: dynamics.velocity(p.position, projected.position, dt) }
}
export function rope() {
  const init = () =>
    Array.from({ length: 11 }, (_, i): Particle => ({
      ...point(-0.13 * Math.sin((Math.PI * i) / 10), 1),
      position: [(i - 5) * 0.118, -0.13 * Math.sin((Math.PI * i) / 10), 0],
      inverseMass: i === 0 || i === 10 ? 0 : 1,
    }))
  const links = init()
    .slice(1)
    .map((_, i) => ({ i, j: i + 1, rest: 0.123, compliance: 0.000025 }))
  let points = init()
  return {
    get points() {
      return points
    },
    reset() {
      points = init()
    },
    step(wind: number, dt: number) {
      points = secondary
        .chain(points, links, [0, -9.81, wind * 2], dt, 2)
        .points.map((p) => secondary.drag(p, 1.22, dt))
    },
  }
}

export function bristles() {
  const patch = geometry.create({
    key: 'crest',
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
    corners: [0, 1, 2],
  })
  const guides = Array.from({ length: 6 }, (_, i) => {
    const t = i / 7
    return strand.guide(
      strand.root(0, [1 - t, t, 0], patch, 'bristle' + i),
      [
        [0, 0, 0],
        [0, 0.07, 0],
        [0, 0.14, 0],
      ],
      0.007,
    )
  })
  const init = (): GuideState => ({
    tick: 0,
    guides,
    velocities: Object.fromEntries(guides.map((g) => [g.guideKey, g.knots.map(() => [0, 0, 0])])),
  })
  let state = init()
  return {
    get guides() {
      return state.guides
    },
    reset() {
      state = init()
    },
    step(speed: number, dt: number, accel: number, yaw = 0) {
      state = strand.simulate(
        state,
        [speed * 1.6 * Math.sin(yaw) - accel, 8, speed * 1.6 * Math.cos(yaw)],
        {
          tick: state.tick + 1,
          dt,
          damping: 0.09,
          substeps: 2,
        },
      )
    },
  }
}
