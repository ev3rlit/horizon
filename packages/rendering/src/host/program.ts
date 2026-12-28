import { formatInfo } from '../device/shared/formats'
import type { Device, DevicePipeline, PipelineDescription } from '../device/types'
import type {
  Buffer,
  Document,
  Id,
  Plan,
  PlannedPass,
  PlannedResource,
  RasterPass,
  Resource,
  Texture,
} from '../ir/types'
import { fault } from '../ir/fault'
import { elementLayout } from '../shader/layout'
import type { LinkedProgram } from '../shader/types'
import { compilePlan } from '../compile'
import { linkProgram } from '../shader'
import { inputUses, type InputUse } from '../compile/inputs'
import type { HostModules } from './inputs'
import type { PipelineCache } from './pipelines'
import type { CompileProgress } from './types'

export type ReadyProgram = Readonly<{
  material: Id | null
  linked: LinkedProgram
  pipeline: DevicePipeline
}>
/** A plan with everything the device had to compile for it. */
export type ReadyPlan = Readonly<{
  plan: Plan
  /** Programs of each planned pass, in the order of `PlannedPass.programs`. */
  programs: readonly (readonly ReadyProgram[])[]
  resources: ReadonlyMap<Id, PlannedResource>
  inputs: readonly InputUse[]
  /** Whether some program looks at the jitter, which is a sign that it can remove it. */
  readsJitter: boolean
  release(): void
}>

/** Milliseconds that linking may take before the page gets its turn. A frame of 60 Hz has 16. */
const slice = 8
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve))

/** Compiles a document for a device: plan, shaders and pipelines. Nothing is drawn with it
 * until all of it is ready. Rejects with the first problem and keeps nothing then. `progress` hears
 * how many of the pipelines are there. */
export async function preparePlan(
  document: Document,
  device: Device,
  pipelines: PipelineCache,
  modules: HostModules,
  progress: (state: CompileProgress) => void = () => {},
  execution?: import('../ir/types').ExecutionPolicy,
): Promise<ReadyPlan> {
  const plan = compilePlan(document, device.capabilities, execution)
  const resources = new Map(plan.resources.map((item) => [item.resource.id, item]))
  for (const { pass } of plan.passes) if (pass.type === 'host') modules.operation(pass.operation)
  const jobs: Job[] = []
  let began = performance.now()
  for (const [pass, planned] of plan.passes.entries()) {
    if (!('program' in planned.pass)) continue
    for (const [index, { material }] of planned.programs.entries()) {
      const linked = linkProgram(planned, index, plan, device.language)
      const description = describePipeline(planned, linked, material, plan, resources)
      jobs.push({ pass, material, linked, description })
      if (performance.now() - began < slice) continue
      await breathe()
      began = performance.now()
    }
  }
  // Drivers compile a few shaders at a time. When the longest go first, none is left at the end that
  // the others have to wait for.
  const byLength = [...jobs].sort((a, b) => lengthOf(b.linked) - lengthOf(a.linked))
  const wanted: PipelineDescription[] = []
  let done = 0
  progress({ done, total: jobs.length })
  const waiting = new Map(
    byLength.map((job) => {
      wanted.push(job.description)
      const pipeline = pipelines.acquire(job.description)
      const told = pipeline.then((made) => {
        progress({ done: ++done, total: jobs.length })
        return made
      })
      return [job, told]
    }),
  )
  const release = () => wanted.splice(0).forEach((description) => pipelines.release(description))
  // All of them are awaited even when one fails, so that no pipeline arrives unowned.
  const results = await Promise.allSettled(jobs.map((job) => waiting.get(job)!))
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) {
    release()
    throw failed.reason
  }
  const programs: ReadyProgram[][] = plan.passes.map(() => [])
  jobs.forEach(({ pass, material, linked }, i) => {
    const { value } = results[i] as PromiseFulfilledResult<DevicePipeline>
    programs[pass].push({ material, linked, pipeline: value })
  })
  return {
    plan,
    programs,
    resources,
    inputs: firstUses(plan),
    readsJitter: readsJitter(
      plan,
      jobs.map(({ linked }) => linked),
    ),
    release,
  }
}

type Job = Readonly<{
  /** Index in the plan. */
  pass: number
  material: Id | null
  linked: LinkedProgram
  description: PipelineDescription
}>
const lengthOf = ({ wgsl, glsl }: LinkedProgram) =>
  wgsl?.source.code.length ?? glsl!.vertex.code.length + glsl!.fragment.code.length

/** One place is enough to say who misses an input. */
function firstUses(plan: Plan): readonly InputUse[] {
  const found = new Map<Id, InputUse>()
  for (const use of inputUses(plan)) if (!found.has(use.id)) found.set(use.id, use)
  return [...found.values()]
}

function readsJitter(plan: Plan, programs: readonly LinkedProgram[]): boolean {
  const used = new Set(programs.flatMap((program) => program.modules))
  const modules = [...plan.modules, ...plan.document.materials.flatMap((item) => item.modules)]
  const code = [
    ...plan.passes.map(({ pass }) => ('program' in pass ? pass.program.code : '')),
    ...modules.filter((item) => used.has(item.id)).map((item) => item.code),
  ]
  return code.some((text) => /\bview\s*\.\s*jitter\b/.test(text))
}

function describePipeline(
  { pass, method }: PlannedPass,
  program: LinkedProgram,
  material: Id | null,
  plan: Plan,
  resources: ReadonlyMap<Id, PlannedResource>,
): PipelineDescription {
  const resource = (id: Id): Resource => resources.get(id)!.resource
  if (method === 'compute') return { program, targets: [] }
  const targets = (pass.writes ?? []).map(({ resource: id, blend }) => ({
    format: (resource(id) as Texture).format,
    ...(blend && { blend }),
  }))
  if (pass.type !== 'raster')
    return { program, targets, raster: { cull: 'none', topology: 'triangles', vertices: [] } }
  const surface = plan.document.materials.find((item) => item.id === material)
  return {
    program,
    targets,
    raster: {
      ...(pass.depth && {
        depth: {
          format: (resource(pass.depth.resource) as Texture).format,
          write: pass.depth.write ?? true,
          compare: pass.depth.compare ?? 'greater-equal',
          ...(pass.depth.bias && { bias: pass.depth.bias }),
        },
      }),
      cull: surface?.doubleSided ? 'none' : (pass.cull ?? 'back'),
      topology: pass.topology ?? 'triangles',
      vertices: vertexLayouts(pass, resource),
    },
  }
}
function vertexLayouts(pass: RasterPass, resource: (id: Id) => Resource) {
  return (pass.vertices ?? []).map(({ buffer: id, step, attributes }, i) => {
    const buffer = resource(id) as Buffer
    const layout = elementLayout(buffer.fields)
    return {
      stride: layout.size,
      step: step ?? ('vertex' as const),
      attributes: attributes.map(({ location, field }, k) => {
        const found = layout.fields.find((item) => item.name === field)
        if (!found)
          throw fault(
            'unknownField',
            [pass.id, 'vertices', i, 'attributes', k, 'field'],
            `The buffer ${id} has no field ${field}.`,
            { buffer: id, field, known: layout.fields.map((item) => item.name) },
          )
        return { location, offset: found.offset, type: found.type }
      }),
    }
  })
}

/** How the GPU memory of a texture may be used. A target that can be drawn to can also be
 * cleared, which the scheduler asks for when the pass that fills it is skipped. */
export function textureUsage(
  plan: Plan,
  texture: Texture,
): Readonly<{ store: boolean; render: boolean }> {
  const support = plan.capabilities.formats[texture.format]
  const writers = plan.passes.filter(
    ({ writes, depth }) =>
      writes.some(({ to }) => to.resource === texture.id) || depth?.to?.resource === texture.id,
  )
  return {
    store: writers.some(({ method, pass }) => method === 'compute' && pass.type !== 'raster'),
    render:
      support?.render === true &&
      (formatInfo[texture.format].kind === 'depth' ||
        // A host pass writes from the CPU, but clearing before it is a draw.
        writers.some(
          ({ pass, writes }) => pass.type !== 'host' || writes.some(({ load }) => load === 'clear'),
        )),
  }
}
