import type { PassStep } from '../compile/types'
import type { Device, Pixels } from '../device/types'
import type { Buffer, HostPass, Id, Plan, PlannedPass, Texture } from '../ir/types'
import type { ScenePack } from '../scene/pack'
import type { ViewCamera as Camera, RenderWorld } from '../scene/types'
import { fault } from '../ir/fault'
import type { InputUse } from '../compile/inputs'
import type { HostModules } from './inputs'
import type { Storage } from './storage'
import type { HostContext, HostModule, InputValue } from './types'
import type { Uploads } from './uploads'

/** State that host modules keep, one per module and scope. */
export type ModuleStates = Map<HostModule, unknown>
/** Only present while checking inputs. Live host states never enter this cache. */
export const probeValues = Symbol('probeValues')
export type ProbeValues = Map<Id, InputValue>
// Only the producer of an immutable input may opt it into sharing, for this
// particular id and frame. Ordinary typed arrays still need a snapshot.
const immutableInputs = Symbol('immutableInputs')
export function immutableInput<T extends InputValue>(
  context: HostContext & { [immutableInputs]?: Map<Id, InputValue> },
  id: Id,
  value: T,
): T {
  context[immutableInputs]?.set(id, value)
  return value
}
/** View-local work prepared with the inputs, adopted only after queue acceptance. */
const shadowFrame = Symbol('shadowFrame')
export type ShadowFrame = {
  draft?: unknown
  cycle?: string
  remaining?: number
  cull?: (pack: ScenePack) => ScenePack
}
/** Access only the current view’s speculative shadow state. Input probes have none. */
export function shadowOf(context: HostContext): ShadowFrame | undefined {
  return (context as HostContext & { [shadowFrame]?: ShadowFrame })[shadowFrame]
}
export type ContextSource = Readonly<{
  display?: HostContext['display']
  shadow?: ShadowFrame
  probe?: ProbeValues
  device: Device
  plan: Plan
  modules: HostModules
  world: RenderWorld
  camera: Camera
  time: number
  delta: number
  frame: number
  renderSize: readonly [number, number]
  outputSize: readonly [number, number]
  historyValid: boolean
  states: Readonly<{ view: ModuleStates; world: ModuleStates }>
  resources: ReadonlyMap<Id, Readonly<{ resource: Texture | Buffer }>>
  /** Also what no pass uses, because the size of something else may follow it. */
  declared: ReadonlyMap<Id, Texture | Buffer>
  storage(id: Id): Storage | null
  uploads: Uploads
  measure(name: string, value: number): void
  afterSubmit?(notify: (ran?: (pass: Id) => boolean) => void): void
  capture?: boolean
  readback(to: Id): Readonly<{ frame: number; pixels: Pixels }> | null
}>

/** What host modules see during one frame. */
export type FrameContext = Readonly<{
  /** Asks the modules for everything that a plan needs, and throws when nobody supplies one. */
  inputs(uses: readonly InputUse[]): Readonly<Record<Id, InputValue>>
  of(module: HostModule, running?: Readonly<{ planned: PlannedPass; step: PassStep }>): HostContext
}>

/** The uniforms of a running pass, after levers and inputs. */
const uniformsOf = ({ planned, step }: Readonly<{ planned: PlannedPass; step: PassStep }>) =>
  Object.fromEntries(
    Object.entries(planned.pass.uniforms ?? {}).map(([name, { value }]) => [
      name,
      step.uniforms[name] ??
        (typeof value === 'object' && 'kind' in value ? step.inputs[value.id] : value),
    ]),
  )

/** Creates the contexts of one frame. Every input is computed at most once. */
export function createFrameContext(source: ContextSource): FrameContext {
  const { uploads, states } = source
  // Input lookups share the same read-only context for this module and frame.
  // An operation always gets its own writes, resources and resolved uniforms.
  const readers = new Map<HostModule, HostContext>()
  const known = new Map<Id, InputValue | undefined>()
  const immutable = source.capture ? new Map<Id, InputValue>() : undefined
  const asking = new Set<Id>()
  const ask = (id: Id): InputValue | undefined => {
    if (known.has(id)) return known.get(id)
    if (asking.has(id))
      throw fault('inputCycle', ['inputs', id], `The input ${id} depends on itself.`, {
        chain: [...asking],
      })
    asking.add(id)
    try {
      const supplied = source.modules.input(id, (module) => of(module))
      const value =
        immutable && typeof supplied === 'object' && immutable.get(id) !== supplied
          ? supplied.slice()
          : supplied
      known.set(id, value)
      return value
    } finally {
      asking.delete(id)
    }
  }
  const resource = (id: Id) => {
    const found = source.resources.get(id)?.resource ?? source.declared.get(id)
    if (!found)
      throw fault('unknownResource', ['resources', id], `The plan has no resource ${id}.`, {
        resource: id,
      })
    return found
  }
  const of: FrameContext['of'] = (module, running) => {
    if (!running) {
      const reader = readers.get(module)
      if (reader) return reader
    }
    /** The copy that the running pass may write. */
    const target = (id: Id, kind: Storage['shape']['kind']) => {
      const at = running?.planned.writes.findIndex((item) => item.write.resource === id) ?? -1
      if (!running || at < 0)
        throw fault(
          'undeclaredWrite',
          ['passes', running?.planned.pass.id ?? module.id, 'writes'],
          running
            ? `The operation ${(running.planned.pass as HostPass).operation} writes ${id}, but its pass does not declare that.`
            : `The module ${module.id} writes ${id} outside an operation.`,
          { resource: id, module: module.id },
        )
      const storage = source.storage(id)
      if (storage?.shape.kind !== kind)
        throw fault('usage', ['resources', id], `${id} is not a ${kind}.`, { resource: id })
      return { storage, copy: running.step.writes[at].copy }
    }
    const context: HostContext = {
      ...(immutable && { [immutableInputs]: immutable }),
      ...(source.probe && { [probeValues]: source.probe }),
      ...(source.shadow && { [shadowFrame]: source.shadow }),
      ...(source.display && { display: source.display }),
      device: source.device,
      plan: source.plan,
      world: source.world,
      camera: source.camera,
      time: source.time,
      delta: source.delta,
      frame: source.frame,
      renderSize: source.renderSize,
      outputSize: source.outputSize,
      historyValid: source.historyValid,
      running: running
        ? { pass: running.planned.pass as HostPass, uniforms: uniformsOf(running) }
        : null,
      afterSubmit: (notify) => source.afterSubmit?.(notify),
      optionalInput: ask,
      state<T>(scope: 'view' | 'world', create: () => T): T {
        if (!states[scope].has(module)) states[scope].set(module, create())
        return states[scope].get(module) as T
      },
      input(id) {
        const value = ask(id)
        if (value === undefined)
          throw fault('missingInput', ['inputs', id], `No host module supplies the input ${id}.`, {
            input: id,
          })
        return value
      },
      resource,
      generation: (id) => (source.resources.has(id) ? (source.storage(id)?.generation ?? 0) : null),
      writeBuffer(id, offset, data, later) {
        const { storage, copy } = target(id, 'buffer')
        const place = { kind: 'buffer', offset } as const
        if (later) uploads.later(storage, copy, place, data, later)
        else uploads.now(storage, copy, place, data)
      },
      writeTexture(id, { x, y, layer = 0, mip = 0, width, height }, data, later) {
        const { storage, copy } = target(id, 'texture')
        const place = { kind: 'texture', mip, layer, region: { x, y, width, height } } as const
        if (later) uploads.later(storage, copy, place, data, later)
        else uploads.now(storage, copy, place, data)
      },
      measure(name, value) {
        if (!Number.isFinite(value))
          throw fault('notFinite', ['metrics', name], 'A metric must be a finite number.', {
            module: module.id,
          })
        source.measure(name, value)
      },
      readback: source.readback,
    }
    if (!running) readers.set(module, context)
    return context
  }
  return {
    of,
    inputs: (uses) =>
      Object.fromEntries(
        uses.map(({ id, path, by, owner }) => {
          const value = ask(id)
          if (value === undefined)
            throw fault(
              'missingInput',
              path,
              `No host module supplies the input ${id}, but ${by} needs it. Add it to the environment of the world or to the inputs of a host module.`,
              { input: id, ...owner },
            )
          return [id, value] as const
        }),
      ),
  }
}
