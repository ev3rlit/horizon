import { selectionFeature } from './session/selection'
import { compilePlan } from '../compile/plan'
import type { Device } from '../device/types'
import { EngineFault } from '../engine'
import type { RenderView } from '../host/types'
import { createDisplayGroup } from '../integration/group'
import { define, override } from '../ir/compose'
import { fail } from '../ir/fault'
import type { Document, Feature, ExecutionPolicy } from '../ir/types'
import { sceneVersion } from '../scene/changes'
import type { RenderWorld, ViewCamera } from '../scene/types'
import { farOptions } from './declarations'
import { farDrawHost, type FarPayload, type OwnerTable } from './draw'
import {
  createFarSession,
  farLimits,
  farHierarchy,
  type FarDirectory,
  type FarLimits,
  type Provider,
} from './session'
import { farTemporalResolve } from './surface/time'
import type { Pair } from './types'

export type FarSceneInputs = Readonly<{
  features: readonly Feature[]
  directories: readonly FarDirectory[]
  payload: FarPayload
  providers?: readonly Provider[]
  observe?: (view: string, table: Readonly<OwnerTable>) => void
  limits?: FarLimits
  residency?: import('./session/types').PagePipeline['residency']
  execution?: ExecutionPolicy
}>

/** Replacing a resolver preserves the caller's options and never adds a second resolve. */
export function withFarScene(base: Document, inputs: FarSceneInputs) {
  const resolver = base.features.find((f) => f.id === 'resolve.temporal')
  const frame = inputs.features.find((f) => f.id === 'far.frame')
  const local = frame && farOptions(frame, 'frame').history === 'local'
  const extra =
    resolver && local
      ? [
          override(
            farTemporalResolve(
              Object.fromEntries(Object.entries(resolver.parameters).map(([k, v]) => [k, v.value])),
            ),
          ),
        ]
      : []
  const hierarchy =
    inputs.directories.some((d) => d.gpuFrontier) &&
    (!inputs.execution?.mode || inputs.execution.mode === 'auto')
  return define(base.id, base, ...extra, ...inputs.features, ...(hierarchy ? [selectionFeature()] : []))
}

/** Bind one immutable publication to a renderer. Dynamic providers can instead
 * keep a Session across publications and submit receipts explicitly. */
export function bindFarScene(device: Device, document: Document, inputs: FarSceneInputs) {
  const plan = compilePlan(document, device.capabilities, inputs.execution)
  if (!plan.far) fail('farFrame', [], 'Apply withFarScene before binding.')
  const presets = new Map(document.features.map((f) => [f.id, f]))
  const linked = plan.far
  const dirs = inputs.directories.map((d) => {
    const group = presets.get('far.group.' + d.owner)
    const clip = presets.get('far.clipmap.' + d.owner)
    if (!group === !clip) fail('farOwnership', [d.owner], 'One group or clipmap must own the directory.')
    const policy = group ? farOptions(group, 'group') : farOptions(clip!, 'clipmap')
    if (policy.source !== d.source.key) fail('farOwnership', [d.owner], 'Wrong directory source.')
    const forms = new Set(
      linked.uses
        .filter((u) => {
          const f = document.features[linked.roles[u.owner].featureIndex]
          return f === group || f === clip || f.parameters.group?.value === d.owner
        })
        .map((u) => u.form),
    )
    return {
      ...d,
      gpuFrontier: d.gpuFrontier && plan.passes.some((item) => item.pass.id === 'far.select'),
      policy: { ...d.policy, ...policy },
      visibility: (...args: Parameters<NonNullable<FarDirectory['visibility']>>) => {
        const custom = d.visibility?.(...args)
        return {
          occluded: custom?.occluded,
          refine: custom?.refine,
          allowed: (
            n: FarDirectory['roots'][number],
            c: FarDirectory['roots'][number]['candidates'][number],
          ) => forms.has(c.form) && (custom?.allowed?.(n, c) ?? true),
        }
      },
    }
  })
  const sources = linked.requiredSources.map(({ key, kind }) => {
    const source = dirs.find((d) => d.source.key === key)?.source
    if (!source && kind !== 'samples')
      fail('farOwnership', [key], 'Missing placement or terrain directory.')
    return source ?? { key, revision: 1, manifest: 'rank.' + key }
  })
  const providers = sources.map(
    (source) =>
      inputs.providers?.find((p) => p.source.key === source.key) ?? {
        source,
        roots: [],
        read: async () => {
          throw Error('Unbound external page ' + source.key)
        },
      },
  )
  const opened = createFarSession({ ...plan, far: linked }, providers, inputs.limits ?? farLimits, {
    ...farHierarchy(dirs),
    residency: inputs.residency,
    module: farDrawHost(inputs.payload, inputs.observe),
  })
  if (!opened.ok) throw new EngineFault(opened.error)
  const session = opened.value
  const group = createDisplayGroup(session.hooks)
  let seq = 0,
    closed = false,
    completion: Promise<void> | undefined,
    failed: unknown
  const drain = () => {
    completion ??= session
      .complete()
      .then((done) => {
        if (!done.ok) failed = new EngineFault(done.error)
      })
      .finally(() => {
        completion = undefined
      })
  }
  function render(
    views: readonly RenderView[],
    world: RenderWorld,
    time: number,
    delta: number,
    cut: boolean,
    cameras: readonly ViewCamera[],
    size: Pair,
  ) {
    if (closed || views.length !== cameras.length || !views.length)
      fail('farDisplay', [], 'Require one camera per live view.')
    if (failed) throw failed
    const stamp = sceneVersion(world)?.publication ?? {
      scope: { id: world.id, generation: 1 },
      source: sources.map((s) => s.key),
      clock: 'display',
      // An immutable source projection has its own tick. Display time may be fractional.
      at: inputs.residency?.at ?? time,
      revision: seq + 1,
    }
    const ready = session.prepare(
      {
        deviceGeneration: views[0].deviceGeneration,
        seq: ++seq,
        time,
        delta,
        publication: {
          world: world.id,
          sources,
          lineage: world.id,
          snapshot: String(stamp.revision),
          stamp,
        },
        eyes: views.map((v, i) => ({
          kind: i ? 'aux' : 'main',
          id: v.id,
          camera: cameras[i],
          size,
          previous: session.previous(v.id),
          cut,
        })),
      },
      world,
    )
    if (!ready.ok) throw new EngineFault(ready.error)
    try {
      const report = group.render({ views, seq, time, delta, cut, lease: ready.value.id })
      if (session.stats().held >= 3) drain()
      return report
    } catch (e) {
      session.abort(
        ready.value.id,
        e instanceof EngineFault && e.data.context.retry === true ? 'unsubmitted' : 'unknown',
      )
      drain()
      throw e
    }
  }
  return {
    render,
    module: session.module,
    session,
    dispose() {
      if (closed) return
      closed = true
      group.dispose()
      if (session.stats().held) void session.complete()
      session.dispose()
    },
  }
}
