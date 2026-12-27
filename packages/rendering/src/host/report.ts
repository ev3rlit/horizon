import { lowerWork } from './work'
import { typeName } from '../compile/inspect'
import type { FrameTiming, PassTiming } from '../device/types'
import type { Id, Pass, PlannedResource } from '../ir/types'
import type { ReadyPlan } from './program'
import { storageBytes, type Storage } from './storage'
import type { ViewReport } from './types'
import type { FrameRecord } from './view'

/** Time during which at least one of the passes ran. Null when one could not be measured. */
export function unionOf(passes: readonly PassTiming[]): number | null {
  if (!passes.length || passes.some((item) => item.milliseconds === null)) return null
  let total = 0
  let end = -Infinity
  for (const item of [...passes].sort((a, b) => a.begin - b.begin)) {
    total += Math.max(0, item.end - Math.max(end, item.begin))
    end = Math.max(end, item.end)
  }
  return total
}

/** Describes what a view did in its last frame and what it keeps on the GPU. */
export function report(
  from: Readonly<{
    id: string
    execution: ViewReport['execution']
    world: string
    renderSize: readonly [number, number]
    outputSize: readonly [number, number]
    ready: ReadyPlan
    /** Null when the plan has not been drawn yet. */
    last: FrameRecord | null
    timing: FrameTiming | null
    roomOf: ReadonlyMap<Id, string>
    storage(id: Id): Storage | null
  }>,
): ViewReport {
  const { ready, last, timing } = from
  const { plan } = ready
  /** Devices call the pass that shows the image `present`, whatever the document calls it. */
  const gpu = (pass: Pass) => {
    const label = pass.type === 'present' ? 'present' : pass.id
    return unionOf(timing?.passes.filter((item) => item.label === label) ?? [])
  }
  const states = new Map(last?.scheduled.passes.map((item) => [item.pass, item.state]))
  return {
    ...(plan.work &&
      last &&
      plan.work.policy.trace !== 'off' && { work: lowerWork(plan, plan.work, last) }),
    ...(last && { submission: last.submission }),
    id: from.id,
    execution: from.execution,
    world: from.world,
    frame: last?.frame ?? -1,
    renderSize: from.renderSize,
    outputSize: from.outputSize,
    passes: last
      ? plan.passes.map(({ pass, feature }) => ({
          pass: pass.id,
          feature,
          state: states.get(pass.id)!,
          cpu: last.cpu.get(pass.id) ?? 0,
          gpu: gpu(pass),
        }))
      : [],
    resources: plan.resources.map((planned) => resourceReport(planned, from)),
    timing,
    metrics: {
      ...last?.metrics,
      ...(typeof timing?.gpu === 'number' && { 'render.frame.gpu.duration': timing.gpu }),
    },
  }
}

function resourceReport(
  { resource, writers, readers }: PlannedResource,
  { last, roomOf, storage }: Parameters<typeof report>[0],
): ViewReport['resources'][number] {
  const { id } = resource
  const size = last?.scheduled.sizes[id]
  const found = storage(id)
  const room = roomOf.get(id)
  return {
    id,
    type: typeName(resource),
    size: !size ? [] : size.kind === 'buffer' ? [size.count] : [size.width, size.height, size.depth],
    ...(resource.kind === 'texture' && { format: resource.format }),
    ...(size?.kind === 'texture' && { mips: size.mips }),
    lifetime: resource.lifetime.kind,
    estimatedBytes: found ? storageBytes(found.shape) : 0,
    producers: writers,
    consumers: readers,
    sharedWith: [...roomOf].flatMap(([other, key]) => (key === room && other !== id ? [other] : [])),
  }
}
