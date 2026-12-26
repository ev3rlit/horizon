import type { Ref } from '../composition/schema.js'
import type { LinkedWorld } from './definition.js'
import { reject, type Instance, type WorldHandle } from './instance.js'
import type { WorldRuntime } from './runtime.js'

type Resolve = (handle: WorldHandle) => Instance
const runtimes = new WeakMap<object, Resolve>()

// A single-world session can outlive its capture (stop or dispose). A
// successful replacement, new sibling, clock change or host close ends the
// original owner's exclusive scope even if that capture has already gone.
const exclusive = new WeakMap<object, () => void>()

export function onScopeChange<T>(host: WorldRuntime<T>, release: () => void) {
  exclusive.set(host, release)
}

export function releaseScope<T>(host: WorldRuntime<T>) {
  const release = exclusive.get(host)
  if (!release) return
  exclusive.delete(host)
  release()
}

// Keep access to the idle gate and the actual generation out of the public runtime.
export function registerCapture<T>(host: WorldRuntime<T>, resolve: Resolve) {
  runtimes.set(host, resolve)
}

type Point = Readonly<{
  steps: number
  positionUs: number
  halted: boolean
  values: readonly number[]
}>

type Source = {
  world: Instance
  resolve: Resolve
  readers: readonly (() => number)[]
  onInvalidate?: () => void
}

function sample({ world, readers }: Source): Point {
  return Object.freeze({
    steps: world.clock.steps,
    positionUs: world.clock.position,
    halted: false,
    values: Object.freeze(readers.map((read) => read())),
  })
}

/** Pin numeric fields after each successful step, including those within a single advance. */
export function captureWorld<T>(
  host: WorldRuntime<T>,
  handle: WorldHandle,
  fields: readonly Ref[],
  verify: (definition: LinkedWorld, customAlgebra: boolean) => void,
  onInvalidate?: () => void,
) {
  const resolve = runtimes.get(host) ?? reject('stale')
  const world = resolve(handle).live('capture')
  world.require('capture', 'running', 'paused')
  const def = world.def
  verify(def, world.project.customAlgebra)
  const readers = Array.from(fields, (field) => world.simulation.reader(field))
  // A failed check must leave no registration, even if verification re-entered the host.
  if (resolve(handle).def !== def) reject('stale')
  world.require('capture', 'running', 'paused')
  if (world.capture) reject('owner')
  return attach({ world, resolve, readers, onInvalidate })
}

function attach(initial: Source) {
  let source: Source | undefined = initial
  let latest: Point | undefined = sample(source)
  let expired = false

  function release(stale: boolean) {
    if (!source) return
    const { world, onInvalidate } = source
    world.capture = undefined
    source = undefined
    latest = undefined
    expired = stale
    if (stale) {
      try {
        onInvalidate?.()
      } catch (error) {
        world.observerFailure(error)
      }
    }
  }

  source.world.capture = {
    commit() {
      if (!source) return
      try {
        latest = sample(source)
      } catch (error) {
        // Never label an older or partial sample with the new completion time.
        latest = undefined
        source.world.observerFailure(error)
      }
    },
    invalidate: () => release(true),
  }
  return Object.freeze({
    read(): Point {
      if (!source) reject(expired ? 'stale' : 'closed')
      const world = source.resolve(source.world.handle)
      if (!latest) reject('unavailable')
      if (world.status === 'failed' && !latest.halted)
        latest = Object.freeze({ ...latest, halted: true })
      return latest
    },
    close: () => release(false),
  })
}
