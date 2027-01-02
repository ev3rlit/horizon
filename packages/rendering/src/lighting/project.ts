import type { Document, Material } from '../ir/types'
import type { RenderWorld } from '../scene/types'
import type { HostModule } from '../host/types'
import { same } from '../ir/data'
import { sceneHost } from '../host/scene'
import { shadowHost } from '../features/shadow'
import { dataOf, linkFrame, topologyOf, type FixedFrame } from '../offline/frame'
import { instancePublisher } from '../scene/changes'
import { displaceWorld } from '../offline/geometry'
import { compose } from './policy'
import { bindReceiverIdentity, type ReceiverIdentity } from './receiver-page'
import { host, identify } from './host'
import type { CaptureSource } from './cache-edits'
import { fail } from '../ir/fault'

/** Current light values for a raster material that shares the source's geometry. */
export type Bindings = Readonly<{
  materials?: readonly Material[]
  /** Identity of the committed world and its spatial origin. A change retires
   * both receiver mappings even if every array and packed slot is reused. */
  identity?: ReceiverIdentity
  /** Immutable instance rows in the same mesh and surface namespace. Supply all
   * rows, preserving unchanged references. Motion invalidates capture support. */
  instances?: RenderWorld['instances']
  inputs?: RenderWorld['environment']
  /** Replacement lights are evaluated at the receiver. They may move during a capture. */
  lights?: RenderWorld['lights']
  /** IDs of the stable prefix of lights, in scene order. The directional sun
   * always participates. Other lights remain live at the visible surface. */
  captureLights?: readonly string[]
  /** Only live, non-occluding signals may opt out of capture invalidation. */
  immediate?: readonly string[]
}>
type Snapshot = ReturnType<typeof dataOf>
const dark = [0, 0, 0] as const

/** Retain a displacement cut per projection session. No global scene or device ownership. */
export function projector() {
  const controller = host()
  const publishMotion = instancePublisher()
  const modules: readonly HostModule[] = [sceneHost(), shadowHost(), controller.module]
  let cut: RenderWorld | undefined,
    geometry = '',
    source: Snapshot | undefined
  let dependencies: readonly string[] = []
  let world: RenderWorld | undefined,
    revision = 0,
    rebuilds = 0,
    programs = 0,
    epoch = 0
  let active: Document | undefined,
    document: Document | undefined,
    materials: readonly Material[] = []
  let dependencyStamp = ''
  let previousCapture: readonly string[] | undefined
  let previousImmediate: readonly string[] | undefined
  let previousVirtual = false
  let previousIdentity: ReceiverIdentity | undefined
  function project(frame: FixedFrame, policy: Document, bindings: Bindings = {}) {
    const { identity } = bindings
    if (
      identity &&
      ![identity.generation, identity.originRevision].every((v) => Number.isSafeInteger(v) && v >= 0)
    )
      fail(
        'lighting.identity',
        ['bindings', 'identity'],
        'Expected a nonnegative generation and origin revision.',
      )
    const snapshot = dataOf(frame)
    const { scene, options } = snapshot
    const original = scene.world
    if (scene.scale && scene.scale.some((s) => s !== 1))
      fail('lighting.grid', ['scene', 'scale'], 'Lighting requires the requested native grid.')
    const changed = source?.scene.document !== scene.document
    const curved = options.heights?.some((h) => h.curvatureBound)
    const topology = topologyOf(frame)
    if (!cut || changed || curved) {
      const linked = options.heights?.length ? linkFrame(frame) : undefined
      dependencies = [...(linked?.heightInputs ?? [])]
    }
    const cutStamp = JSON.stringify([
      topology,
      dependencies.map((id) => original.environment[id]),
      curved ? [scene.camera, frame.size, options.refinementViews] : null,
    ])
    const recut = !cut || geometry !== cutStamp
    if (!cut || recut) {
      const selected = options.heights?.length
        ? displaceWorld(original, linkFrame(frame).geometry)
        : original
      // Publish an immutable instance segment once per cut. The scene host can
      // reuse binding validation and packed transforms across light-only revisions.
      cut = { ...selected, instances: instancePublisher()(selected.instances) }
      geometry = cutStamp
      rebuilds++
    }
    if (bindings.instances && options.heights?.length)
      fail(
        'lighting.motion',
        ['bindings', 'instances'],
        'Displaced geometry requires a new cut for motion.',
      )
    const instances = bindings.instances ? publishMotion(bindings.instances) : cut.instances
    const moved = world && !recut && world.instances !== instances
    const reassigned = !same(previousIdentity, identity)
    if (moved || reassigned) epoch++
    const next = bindings.materials ?? []
    const swapped = active !== policy
    const transportChanged =
      swapped &&
      (active?.features.some((f) => f.id === 'radiance.transport') ||
        policy.features.some((f) => f.id === 'radiance.transport')) &&
      !same(active, policy)
    const edited = changed || transportChanged || !same(next, materials)
    if (!document || swapped || edited) {
      const fresh = compose(scene.document, policy, next)
      if (!document || !same(fresh, document)) {
        document = fresh
        programs++
        if (!swapped || edited) epoch++
      }
      active = policy
      materials = next
    }
    const { ['time.seconds']: clock, ...environment } = original.environment
    const inputs = {
      ...environment,
      ...bindings.inputs,
      'lighting.horizon': options.sky?.horizon ?? dark,
      'lighting.zenith': options.sky?.zenith ?? dark,
    }
    const lights = bindings.lights ?? original.lights
    const virtual = policy.features.some((f) => f.id === 'lighting.receivers')
    const stable = virtual ? bindings.captureLights : undefined
    if (
      !world ||
      recut ||
      moved ||
      reassigned ||
      edited ||
      previousVirtual !== virtual ||
      !same(stable, previousCapture) ||
      (virtual && !same(previousImmediate, bindings.immediate)) ||
      !same(inputs, world.environment) ||
      !same(lights, world.lights)
    ) {
      const staticInputs = Object.entries(inputs).filter(([id]) => !bindings.immediate?.includes(id))
      if (
        stable &&
        (new Set(stable).size !== stable.length || stable.some((id, i) => lights[i]?.id !== id))
      )
        fail(
          'lighting.source',
          ['bindings', 'captureLights'],
          'Capture lights must list a unique stable prefix in scene order.',
        )
      // Packing removes the first directional light. Capture counts use that
      // same packed order. Every stable value, including its intensity, is
      // part of the revision even when a material input is marked immediate.
      const sun = lights.find((l) => l.kind === 'directional')
      const fixed = (stable ? lights.slice(0, stable.length) : lights).filter((l) => l !== sun)
      const space = identity ? [epoch,identity.generation,identity.originRevision] : epoch
      const capture: CaptureSource | undefined = virtual
        ? {
            basis: JSON.stringify([original.id, cutStamp, space, staticInputs]),
            lights: sun ? [sun, ...fixed] : fixed,
          }
        : undefined
      dependencyStamp = JSON.stringify(capture ?? [cutStamp, space, original.lights, staticInputs])
      world = { ...cut, instances, id: original.id, revision: ++revision, environment: inputs, lights }
      previousIdentity = identity && {
        generation: identity.generation,
        originRevision: identity.originRevision,
      }
      if (previousIdentity) bindReceiverIdentity(world, previousIdentity)
      identify(world, dependencyStamp, !!bindings.lights, fixed.length, capture)
      previousVirtual = virtual
      previousCapture = stable
      previousImmediate = bindings.immediate
    }
    source = snapshot
    return {
      sourceKey: frame.sourceKey,
      viewKey: frame.viewKey,
      time: frame.time,
      scene: { world, document, camera: scene.camera, size: frame.size },
      modules,
      stats: { rebuilds, programs, revision },
    }
  }
  return {
    project,
    modules,
    controller,
    dispose() {
      controller.dispose()
      cut = undefined
      world = undefined
      source = undefined
    },
  }
}

/** Prepare a single observation. Use projector() to retain assets during playback. */
export function project(frame: FixedFrame, policy: Document, bindings?: Bindings) {
  return projector().project(frame, policy, bindings)
}
