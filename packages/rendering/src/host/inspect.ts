import { inspectPlan, type PlanPassReport, type PlanReport, type PlanResourceReport } from '../compile'
import { attempt, type Result } from '../engine'
import type { Capabilities, Id } from '../ir/types'
import { fault } from '../ir/fault'
import type { RenderView, ViewReport } from './types'

/** What can be asked about a view that draws. */
export const inspectTopics = [
  'graph',
  'passes',
  'resources',
  'capabilities',
  'timings',
  'memory',
] as const
export type InspectTopic = (typeof inspectTopics)[number]

type LivePass = ViewReport['passes'][number]
type LiveResource = ViewReport['resources'][number]
/** Bytes that a group of resources takes. A shared allocation counts once in a total. */
export type MemoryGroup = Readonly<{ id: string; estimatedBytes: number; resources: readonly Id[] }>

/** The state of one view as plain data. The CLI, the MCP server and an editor show the same. */
export type RenderInspection = Readonly<{
  graph: Readonly<{ document: Id; hash: string }> &
    PlanReport['graph'] &
    Pick<PlanReport, 'culled' | 'cycles' | 'levers' | 'views' | 'notes'>
  passes: readonly (PlanPassReport &
    Readonly<{
      /** What the last frame did with it. Null before the first frame. */
      state: LivePass['state'] | null
      cpu: number | null
      gpu: number | null
    }>)[]
  resources: readonly PlanResourceReport[]
  capabilities: Capabilities & Readonly<{ selected: PlanReport['capabilities']['selected'] }>
  timings: Readonly<{
    execution: ViewReport['execution']
    frame: number
    /** Milliseconds. The GPU time belongs to an earlier frame, and is null when the device
     * cannot measure it; it is never replaced by a CPU time. */
    cpu: number | null
    gpu: number | null
    gpuFrame: number | null
    passes: readonly Readonly<{ id: Id; cpu: number; gpu: number | null }>[]
    metrics: Readonly<Record<string, number>>
  }>
  memory: Readonly<{
    /** Computed from descriptions. A browser does not tell what is resident. */
    basis: 'estimate'
    /** This view, with storage that it shares with other views. */
    estimatedBytes: number
    /** What the same resources would take if none of them shared an allocation. */
    withoutSharing: number
    /** All views of the renderer. Null before the first frame. */
    rendererBytes: number | null
    lifetimes: readonly MemoryGroup[]
    features: readonly MemoryGroup[]
    allocations: readonly MemoryGroup[]
  }>
}>

/** Reports graph, passes, resources, capabilities, timings and memory of a view as plain data.
 * Sizes, states and times are those of the last frame. */
export function inspectRender(view: RenderView): RenderInspection
export function inspectRender<T extends InspectTopic>(view: RenderView, topic: T): RenderInspection[T]
export function inspectRender(
  view: RenderView,
  topic?: InspectTopic,
): RenderInspection | RenderInspection[InspectTopic] {
  if (topic !== undefined && !inspectTopics.includes(topic))
    throw fault('unknownTopic', ['topic'], `There is nothing called ${String(topic)} to inspect.`, {
      topic: String(topic),
      known: [...inspectTopics],
    })
  const live = view.inspect()
  const { plan } = view
  const report = inspectPlan(plan, { sizes: { render: live.renderSize, output: live.outputSize } })
  const passes = new Map(live.passes.map((item) => [item.pass, item]))
  const found = new Map(live.resources.map((item) => [item.id, item]))
  const whole: RenderInspection = {
    graph: {
      document: report.document,
      hash: report.hash,
      ...report.graph,
      culled: report.culled,
      cycles: report.cycles,
      levers: report.levers,
      views: report.views,
      notes: report.notes,
    },
    passes: report.passes.map((item) => {
      const { state = null, cpu = null, gpu = null } = passes.get(item.id) ?? {}
      return { ...item, state, cpu, gpu }
    }),
    resources: report.resources.map((item) => resource(item, found.get(item.id)!)),
    capabilities: { ...plan.capabilities, selected: report.capabilities.selected },
    timings: {
      execution: live.execution,
      frame: live.frame,
      cpu: live.metrics['render.frame.cpu.duration'] ?? null,
      gpu: live.timing?.gpu ?? null,
      gpuFrame: live.timing?.frame ?? null,
      passes: live.passes.map(({ pass, cpu, gpu }) => ({ id: pass, cpu, gpu })),
      metrics: live.metrics,
    },
    memory: memory(report, live),
  }
  return topic === undefined ? whole : whole[topic]
}
/** Inspects a view like `inspectRender` and returns a Result. */
export const inspectRenderResult = (view: RenderView): Result<RenderInspection> =>
  attempt(() => inspectRender(view), 'validation', 'render.inspect')

/** Replaces what the plan computed by what is there, once a frame has made the storage. */
function resource(planned: PlanResourceReport, live: LiveResource): PlanResourceReport {
  if (!live.estimatedBytes) return planned
  const [first, height, depth] = live.size
  return {
    ...planned,
    ...(planned.type === 'buffer' ? { count: first } : { width: first, height, depth, mips: live.mips }),
    estimatedBytes: live.estimatedBytes,
    sharedWith: live.sharedWith,
  }
}

function memory(report: PlanReport, live: ViewReport): RenderInspection['memory'] {
  const planned = new Map(report.resources.map((item) => [item.id, item]))
  const allocations = new Map<string, LiveResource>()
  for (const item of live.resources) allocations.set([item.id, ...item.sharedWith].sort()[0], item)
  const list = [...allocations.values()].filter((item) => item.estimatedBytes > 0)
  /** An allocation belongs to the group of its first resource. */
  const group = (of: (item: LiveResource) => string): MemoryGroup[] => {
    const groups = new Map<string, { estimatedBytes: number; resources: Id[] }>()
    for (const item of list) {
      const key = of(item)
      const known = groups.get(key) ?? { estimatedBytes: 0, resources: [] }
      known.estimatedBytes += item.estimatedBytes
      known.resources.push(item.id, ...item.sharedWith)
      groups.set(key, known)
    }
    return [...groups]
      .map(([id, item]) => ({ id, ...item }))
      .sort((a, b) => b.estimatedBytes - a.estimatedBytes)
  }
  return {
    basis: 'estimate',
    estimatedBytes: list.reduce((sum, item) => sum + item.estimatedBytes, 0),
    withoutSharing: live.resources.reduce((sum, item) => sum + item.estimatedBytes, 0),
    rendererBytes: live.metrics['render.resource.allocated.bytes'] ?? null,
    lifetimes: group((item) => item.lifetime),
    features: group((item) => planned.get(item.id)!.feature),
    allocations: group((item) => item.id),
  }
}
