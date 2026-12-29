/** Fixed-step, three-dimensional contact participant for the editor's passage views. */
import R from '@dimforge/rapier3d-compat'
import type { Review, Version } from 'everlight-engine/live'
import { cartSize, centers, doorBlocks, type Block, type Wing } from './geometry'

type Values = Readonly<Record<string, unknown>>
type Widths = Readonly<Record<Wing, number>>
export type Sample = Readonly<{
  wing: Wing
  step: number
  x: number
  y: number
  z: number
  velocity: number
  contacts: number
  floorContacts: number
  minDistance: number
  firstContact: number
  passed: number
}>
export type Passage = Awaited<ReturnType<typeof createPassage>>
type CartPose = Pick<Sample, 'wing' | 'x' | 'y' | 'z'>

const floorDepth = 8
const maxTravel = floorDepth - cartSize[2] / 2

/** A saved body must stand on its lane and clear all six door solids.
 * Allow 2 mm of floor settling and 0.1 mm of solver contact at a stopped post. */
export function fitsPassage(widths: Widths, pose: CartPose) {
  const { wing, x, y, z } = pose
  if (x !== centers[wing] || Math.abs(y - cartSize[1] / 2) > 0.002 || Math.abs(z) > maxTravel)
    return false
  const position = [x, y, z]
  return (
    position.every(Number.isFinite) &&
    doorBlocks(widths).every(({ center, size }) =>
      center.some((c, i) => Math.abs(position[i] - c) >= (size[i] + cartSize[i]) / 2 - 0.0001),
    )
  )
}

// A copied counter, a paused cart or a trajectory spanning two geometries is
// not evidence. Keep no world or WASM handles alive for a completed trial.
type Trial = { owner: object; values: Values; valid: boolean }
const trials = new WeakMap<Sample, Trial>()

function same(a: Values, b: Values) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  )
}

/** Bind immutable T/K observations to one candidate and all its source revisions. */
export function passageCheck(
  review: Review,
  target: Version,
  before: Sample,
  after: Sample,
  assets: readonly string[] = ['v1', 'v2'],
) {
  const t = trials.get(before),
    k = trials.get(after)
  const wing = before.wing
  const changes = (['east', 'west'] as const).filter((key) => target.values[key] !== review.values[key])
  const available = new Set(assets)
  return (
    values: Values,
    sources: Readonly<Record<string, number>>,
    revision: number,
  ): true | string | undefined => {
    if (
      target.revision !== revision ||
      review.targetRevision !== revision ||
      !same(review.sources, sources) ||
      !same(review.values, values)
    )
      return undefined
    if (target.values.clearance !== undefined && values.clearance === undefined)
      return 'missing-clearance'
    if (values.clearance !== undefined && values.clearance !== values.east) return 'clearance-mismatch'
    if (
      (target.values.material !== undefined || values.material !== undefined) &&
      (typeof values.material !== 'string' || !available.has(values.material))
    )
      return 'asset-missing'
    if (
      !t ||
      !k ||
      t.owner === k.owner ||
      !same(t.values, target.values) ||
      !same(k.values, values) ||
      wing !== after.wing ||
      (changes.length && !changes.includes(wing))
    )
      return undefined
    return t.valid && k.valid ? true : 'contact-mismatch'
  }
}

let ready: Promise<void> | undefined
const still = { x: 0, y: 0, z: 0 }
const half = ([x, y, z]: Block['size']) => new R.Cuboid(x / 2, y / 2, z / 2)
const point = ([x, y, z]: Block['center']) => ({ x, y, z })

function dimensions(values: Values): Widths {
  const { east, west, clearance, floor } = values
  if (typeof east !== 'number' || typeof west !== 'number') throw new Error('invalid-opening')
  if (clearance !== undefined && clearance !== east) throw new Error('clearance-mismatch')
  if (floor !== undefined && floor !== true) throw new Error('unsupported-floor')
  return { east, west }
}

type Scene = {
  world: R.World
  widths: Widths
  walls: Map<string, R.Collider>
  floor: R.Collider
  cart: R.Collider
  body: R.RigidBody
}

function createScene(widths: Widths, pose?: CartPose): Scene {
  const blocks = doorBlocks(widths)
  if (pose && !fitsPassage(widths, pose)) throw new RangeError('invalid-cart-position')
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  try {
    world.timestep = 1 / 60
    const walls = new Map<string, R.Collider>()
    for (const { id, size, center } of blocks)
      walls.set(id, world.createCollider(new R.ColliderDesc(half(size)).setTranslation(...center)))
    const floor = world.createCollider(
      R.ColliderDesc.cuboid(12, 0.1, floorDepth).setTranslation(-5, -0.1, 0).setFriction(0),
    )
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(pose?.x ?? 0, pose?.y ?? 1, pose?.z ?? 3)
        .lockRotations()
        .enabledTranslations(false, true, true)
        .setCcdEnabled(true),
    )
    const cart = world.createCollider(new R.ColliderDesc(half(cartSize)).setFriction(0), body)
    return { world, widths, walls, floor, body, cart }
  } catch (error) {
    world.free()
    throw error
  }
}

// Retain the current rigid body, velocity, locks and contact state. Only the
// affected posts change. The candidate has no influence on a step in progress.
function prepareScene(source: Scene, widths: Widths): Scene {
  const blocks = doorBlocks(widths)
  const world = R.World.restoreSnapshot(source.world.takeSnapshot())
  try {
    const walls = new Map<string, R.Collider>()
    for (const { id, wing, part, size, center } of blocks) {
      const collider = world.getCollider(source.walls.get(id)!.handle)
      if (part !== 'top' && widths[wing] !== source.widths[wing]) {
        collider.setShape(half(size))
        collider.setTranslation(point(center))
      }
      walls.set(id, collider)
    }
    return {
      world,
      widths,
      walls,
      body: world.getRigidBody(source.body.handle),
      cart: world.getCollider(source.cart.handle),
      floor: world.getCollider(source.floor.handle),
    }
  } catch (error) {
    world.free()
    throw error
  }
}

function occupied(scene: Scene, position: R.Vector, reserved?: number) {
  const rotation = scene.body.rotation()
  const shape = scene.cart.shape
  for (const wall of scene.walls.values()) {
    if (wall.intersectsShape(shape, position, rotation)) return true
    if (reserved !== undefined && reserved !== position.z) {
      const delta = { x: 0, y: 0, z: reserved - position.z }
      if (wall.castShape(still, shape, position, rotation, delta, 1, true)) return true
    }
  }
  return false
}

function counters() {
  return { step: 0, contacts: 0, floorContacts: 0, minDistance: 0, firstContact: 0, passed: 0 }
}

/** Open one independent simulation. Edits are prepared privately and rechecked before publication. */
export async function createPassage(values: Values, position?: CartPose) {
  let committed = Object.freeze({ ...values })
  const pose = position && { ...position }
  await (ready ??= R.init())
  let current = createScene(dimensions(committed), pose)
  const owner = {}
  let trial: Trial | undefined
  let wing: Wing = pose?.wing ?? 'east'
  let stats = counters()
  let epoch = 0
  let reserved: number | undefined
  const owned = new Set([current])
  function release(scene: Scene) {
    if (owned.delete(scene)) scene.world.free()
  }
  function live() {
    if (!owned.has(current)) throw new Error('closed')
    return current
  }
  function read(): Sample {
    const { body } = live()
    const { x, y, z } = body.translation()
    const sample = Object.freeze({ ...stats, wing, x, y, z, velocity: body.linvel().z })
    if (trial && sample.step === 120) {
      const blocked = sample.contacts > 0 && sample.passed === 0
      const passed = sample.contacts === 0 && sample.passed === 81
      const width = current.widths[wing]
      const valid =
        trial.valid &&
        sample.floorContacts > 0 &&
        sample.minDistance >= -0.05 &&
        ((width >= cartSize[0] * 1000 && passed) || (width <= cartSize[0] * 1000 && blocked))
      trials.set(sample, { ...trial, valid })
    }
    return sample
  }
  function park(z: number, where: Wing = wing) {
    const scene = live()
    if (!Number.isFinite(z) || Math.abs(z) > maxTravel) throw new RangeError('outside-floor')
    const position = { x: centers[where], y: 1, z }
    if (occupied(scene, position)) return false
    scene.body.setTranslation(position, true)
    scene.body.setLinvel(still, true)
    scene.world.propagateModifiedBodyPositionsToColliders()
    wing = where
    reserved = undefined
    stats = counters()
    trial = undefined
    epoch++
    return true
  }

  return {
    read,
    park,
    push(where: Wing = wing) {
      park(3, where)
      current.body.setLinvel({ x: 0, y: 0, z: -3 }, true)
      trial = { owner, values: committed, valid: true }
    },
    /** Drive the live cart without teleporting it or resetting its contact history. */
    drive(velocity: number) {
      const { body } = live()
      if (!Number.isFinite(velocity) || Math.abs(velocity) > 3) throw new RangeError('invalid-velocity')
      body.setLinvel({ x: 0, y: body.linvel().y, z: velocity }, true)
      epoch++
      trial = undefined
    },
    // A committed destination is different from an unconsumed movement intent.
    reserve(z?: number) {
      live()
      if (z !== undefined && (!Number.isFinite(z) || Math.abs(z) > maxTravel))
        throw new RangeError('outside-floor')
      reserved = z
    },
    step(): Sample {
      const { world, cart, floor, walls, body } = live()
      world.step()
      stats.step++
      epoch++
      let hit = false
      for (const wall of walls.values())
        world.contactPair(wall, cart, (manifold) => {
          if (manifold.numSolverContacts()) hit = true
          for (let j = 0; j < manifold.numContacts(); j++)
            stats.minDistance = Math.min(stats.minDistance, manifold.contactDist(j))
        })
      if (hit) {
        stats.contacts++
        stats.firstContact ||= stats.step
      }
      world.contactPair(floor, cart, (manifold) => {
        if (manifold.numSolverContacts()) stats.floorContacts++
      })
      const { x, y, z } = body.translation()
      if (z + cart.halfExtents().z < -0.51) stats.passed ||= stats.step
      if (trial) {
        const width = current.widths[wing]
        trial.valid &&=
          x === centers[wing] &&
          Math.abs(y - 1) < 0.01 &&
          (width >= cartSize[0] * 1000 || z >= 0.85) &&
          (width <= cartSize[0] * 1000 || Math.abs(z - (3 - 0.05 * stats.step)) < 0.001)
      }
      return read()
    },
    // Read back the actual colliders independently of the projected render blocks.
    inspect() {
      const { walls, cart, world } = live()
      const extents = cart.halfExtents()
      const blocks = doorBlocks(current.widths).map((block): Block => {
        const wall = walls.get(block.id)!
        const p = wall.translation()
        const h = wall.halfExtents()
        return { ...block, center: [p.x, p.y, p.z], size: [2 * h.x, 2 * h.y, 2 * h.z] }
      })
      return {
        blocks,
        cart: [2 * extents.x, 2 * extents.y, 2 * extents.z],
        timestep: world.timestep,
        reserved,
        pending: owned.size - 1,
      }
    },
    prepare(next: Values, previous: Values) {
      const base = live()
      if (previous.floor === true && !Object.hasOwn(next, 'floor')) throw new Error('unsupported-floor')
      if (Object.hasOwn(previous, 'clearance') && !Object.hasOwn(next, 'clearance'))
        throw new Error('missing-clearance')
      const widths = dimensions(next)
      const pending = Object.freeze({ ...next })
      function publish() {
        committed = pending
        trial = undefined
      }
      if (base.widths.east !== previous.east || base.widths.west !== previous.west)
        throw new Error('stale-physics')
      if (base.widths.east === widths.east && base.widths.west === widths.west)
        return { install: publish, discard() {} }
      let candidate = prepareScene(base, widths)
      owned.add(candidate)
      let at = epoch
      return {
        validate() {
          if (live() !== base || !owned.has(candidate)) return 'stale-physics'
          if (widths[wing] < base.widths[wing] && occupied(candidate, base.body.translation(), reserved))
            return 'occupied'
          if (epoch !== at) {
            release(candidate)
            candidate = prepareScene(base, widths)
            owned.add(candidate)
            at = epoch
          }
          return undefined
        },
        install() {
          current = candidate
          publish()
        },
        discard() {
          if (current !== candidate) release(candidate)
        },
        notify() {
          if (current !== base) release(base)
        },
      }
    },
    close() {
      for (const scene of owned) release(scene)
    },
  }
}
