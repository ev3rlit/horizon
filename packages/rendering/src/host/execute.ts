import { formatInfo } from '../device/shared/formats'
import { rangeInput } from '../compile/facts'
import { amount, mipExtent, required } from '../compile/size'
import type { PassStep, ResourceSize, Step, StepRead } from '../compile/types'
import type { Bound, DeviceDraw, Encoder, Pixels, RasterWork, Rect } from '../device/types'
import type {
  ComputePass,
  Id,
  Input,
  PlannedPass,
  RasterPass,
  Read,
  Uniform,
  Value,
  Write,
} from '../ir/types'
import { fault } from '../ir/fault'
import { imageWorkgroup } from '../shader/interface'
import { packUniforms, type PackValue } from '../shader/layout'
import type { Binding, LinkedProgram } from '../shader/types'
import type { Placeholders } from './placeholders'
import type { ReadyPlan, ReadyProgram } from './program'
import { bufferAt, textureAt, type Storage } from './storage'
import type { Place } from './uploads'

/** What the steps of a frame work with. */
export type FrameWork = Readonly<{
  encoder: Encoder
  ready: ReadyPlan
  sizes: Readonly<Record<Id, ResourceSize>>
  storage(id: Id): Storage | null
  placeholders: Placeholders
  /** The `view` block that a pass sees. */
  viewBlock(step: PassStep): Uint8Array
  host(planned: PlannedPass, step: PassStep): void
  deliver(to: Id, pixels: Promise<Pixels>): void
  present(from: Id, copy: number): void
  /** Writes from the CPU, for storage that no draw can clear. */
  fill(storage: Storage, copy: number, place: Place, data: ArrayBufferView): void
  count: DrawCount
}>
/** Work that a frame gave to the GPU, as far as the CPU knows it. */
export type DrawCount = {
  calls: number
  instances: number
  triangles: number
  /** Draw records whose numbers only the GPU knows. */
  unknown: number
}

type Triple = readonly [number, number, number]
type Part = Readonly<{ origin: Triple; size: Triple; target: Triple }>

/** Gives one step of the schedule to the device. */
export function runStep(step: Step, work: FrameWork): void {
  if (step.kind === 'clear') return clear(step, work)
  if (step.kind === 'duplicate') return copy(step.resource, step.from, step.resource, step.to, work)
  const planned = work.ready.plan.passes[step.index]
  const { pass } = planned
  switch (pass.type) {
    case 'image':
      return image(planned, step, work)
    case 'compute':
      return compute(planned, pass, step, work)
    case 'raster':
      return raster(planned, pass, step, work)
    case 'host':
      return work.host(planned, step)
    case 'copy':
      return copy(pass.from, step.reads[0]!.copy, pass.to, step.writes[0].copy, work, {
        from: planned.reads[0].read,
        to: planned.writes[0].write,
      })
    case 'readback': {
      const storage = work.storage(pass.from)
      const at = step.reads[0]!.copy
      const { mip = 0, layer = 0 } = planned.reads[0].read
      const from =
        storage?.shape.kind === 'buffer'
          ? bufferAt(storage, at, pass.from)
          : { texture: textureAt(storage, at, pass.from), mip, layer }
      return work.deliver(pass.to, work.encoder.read(from))
    }
    case 'present':
      return work.present(pass.from, step.reads[0]!.copy)
  }
}

const color = (value: Value | undefined): readonly number[] =>
  value === undefined
    ? [0, 0, 0, 0]
    : typeof value === 'number'
      ? [value, value, value, value]
      : [0, 1, 2, 3].map((i) => value[i] ?? 0)

const textureOf = (id: Id, work: FrameWork) => {
  const { resource } = work.ready.resources.get(id)!
  const size = work.sizes[id]
  if (resource.kind !== 'texture' || size?.kind !== 'texture')
    throw fault('usage', ['resources', id], `${id} is not a texture.`)
  return { texture: resource, size }
}
/** Width, height and depth of the mip that a write goes to. */
const extentOf = ({ resource, mip }: Pick<Write, 'resource' | 'mip'>, work: FrameWork): Triple => {
  const { texture, size } = textureOf(resource, work)
  return mipExtent(texture, size, mip ?? 0)
}

function image(planned: PlannedPass, step: PassStep, work: FrameWork) {
  const { pass } = planned
  const [program] = work.ready.programs[step.index]
  const [first] = planned.writes
  const extent = extentOf(first.write, work)
  const { layer } = first.write
  const target: Triple = [
    step.viewport?.width ?? extent[0],
    step.viewport?.height ?? extent[1],
    extent[2],
  ]
  const region = step.region ?? {
    x: 0,
    y: 0,
    z: layer ?? 0,
    width: target[0],
    height: target[1],
    depth: layer === undefined ? target[2] : 1,
  }
  const part: Part = {
    origin: [region.x, region.y, region.z],
    size: [region.width, region.height, region.depth],
    target,
  }
  if (planned.method === 'compute')
    return work.encoder.compute({
      label: pass.id,
      pipeline: program.pipeline,
      bindings: bind(planned, step, program.linked, work, part),
      workgroups: [
        Math.ceil(region.width / imageWorkgroup[0]),
        Math.ceil(region.height / imageWorkgroup[1]),
        Math.ceil(region.depth / imageWorkgroup[2]),
      ],
    })
  // A draw reaches one slice at a time.
  for (let z = region.z; z < region.z + region.depth; z++) {
    work.encoder.raster({
      label: pass.id,
      colors: colorsOf(planned, step, work, z),
      viewport: { x: 0, y: 0, width: target[0], height: target[1] },
      scissor: { x: region.x, y: region.y, width: region.width, height: region.height },
      batches: [
        {
          pipeline: program.pipeline,
          bindings: bind(planned, step, program.linked, work, {
            ...part,
            origin: [region.x, region.y, z],
            size: [region.width, region.height, 1],
          }),
          vertices: [],
          draw: { kind: 'vertices', count: 3, instances: 1 },
        },
      ],
    })
  }
}

const colorsOf = (
  planned: PlannedPass,
  step: PassStep,
  work: FrameWork,
  slice: number,
): RasterWork['colors'] =>
  planned.writes.map(({ write }, i) => {
    const { copy, load } = step.writes[i]
    return {
      texture: textureAt(work.storage(write.resource), copy, write.resource),
      mip: write.mip ?? 0,
      layer: write.layer ?? slice,
      load,
      ...(load === 'clear' && { clear: color(write.clear) }),
    }
  })

function compute(planned: PlannedPass, pass: ComputePass, step: PassStep, work: FrameWork) {
  const [program] = work.ready.programs[step.index]
  work.encoder.compute({
    label: pass.id,
    pipeline: program.pipeline,
    bindings: bind(planned, step, program.linked, work, null),
    workgroups: workgroupsOf(pass, step, work),
  })
}
function workgroupsOf(pass: ComputePass, step: PassStep, work: FrameWork) {
  const { workgroups } = pass
  if ('indirect' in workgroups) {
    const copy = sourceCopy(step, workgroups.indirect)
    return {
      buffer: bufferAt(work.storage(workgroups.indirect), copy, workgroups.indirect),
      offset: workgroups.offset ?? 0,
    }
  }
  if ('cover' in workgroups) {
    const write = pass.writes?.find((item) => item.resource === workgroups.cover)
    const extent = extentOf(write ?? { resource: workgroups.cover }, work)
    const covered =
      write && step.viewport ? [step.viewport.width, step.viewport.height, extent[2]] : extent
    return covered.map((size, i) => Math.ceil(size / workgroups.size[i])) as [number, number, number]
  }
  return workgroups.map((count) =>
    amount(count, step.inputs, [pass.id, 'workgroups']),
  ) as unknown as Triple
}

const sourceCopy = (step: PassStep, id: Id): number =>
  step.sources.find((source) => source.resource === id)?.copy ?? 0

function raster(planned: PlannedPass, pass: RasterPass, step: PassStep, work: FrameWork) {
  const { depth } = step
  const [first] = planned.writes
  const extent = extentOf(first?.write ?? { resource: pass.depth!.resource }, work)
  const buffer = (id: Id) => bufferAt(work.storage(id), sourceCopy(step, id), id)
  const vertices = (pass.vertices ?? []).map((item) => buffer(item.buffer))
  const indices = pass.indices === undefined ? undefined : buffer(pass.indices)
  const batches = work.ready.programs[step.index].flatMap((program: ReadyProgram) => {
    const draw = drawOf(pass, program.material, step, work)
    if (draw.count === 0) return []
    countDraw(draw, pass, work)
    return [
      {
        pipeline: program.pipeline,
        bindings: bind(planned, step, program.linked, work, null),
        vertices,
        ...(indices && { indices }),
        draw,
      },
    ]
  })
  const whole: Rect = {
    x: 0,
    y: 0,
    width: step.viewport?.width ?? extent[0],
    height: step.viewport?.height ?? extent[1],
  }
  const viewport = pass.viewport ? rectangle(pass.viewport, whole, step) : whole
  // A viewport alone does not cut off wide lines, points or what a shader moves.
  const scissor = pass.viewport ? overlap(viewport, step.region ?? whole) : step.region
  const empty = !!scissor && !(scissor.width && scissor.height)
  work.encoder.raster({
    label: pass.id,
    colors: colorsOf(planned, step, work, 0),
    ...(depth &&
      pass.depth && {
        depth: {
          texture: textureAt(work.storage(depth.resource), depth.copy, depth.resource),
          mip: 0,
          layer: pass.depth.layer ?? 0,
          load: depth.load === 'load' ? 'load' : 'clear',
          clear: planned.depth?.clear ?? 0,
          write: pass.depth.write ?? true,
        },
      }),
    viewport,
    ...(scissor &&
      !empty && {
        scissor: { x: scissor.x, y: scissor.y, width: scissor.width, height: scissor.height },
      }),
    // A part of a cycle may lie beside the viewport. It still clears.
    batches: empty ? [] : batches,
  })
}
/** The part of the targets that a raster pass names, which has to lie inside of them. */
function rectangle(
  viewport: NonNullable<RasterPass['viewport']>,
  whole: Rect,
  { inputs, pass }: PassStep,
): Rect {
  const path = [pass, 'viewport']
  const value = 'kind' in viewport ? required(viewport.id, inputs, path) : viewport
  const [x, y, width, height] = typeof value === 'number' ? [] : value
  if (
    ![x, y, width, height].every((side) => Number.isInteger(side) && side >= 0) ||
    !width ||
    !height ||
    x + width > whole.width ||
    y + height > whole.height
  )
    throw fault('viewport', path, `The viewport of ${pass} does not lie inside its target.`, {
      viewport: [x, y, width, height].map(String),
      target: [whole.width, whole.height],
    })
  return { x, y, width, height }
}
const overlap = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  }
}

function drawOf(pass: RasterPass, material: Id | null, step: PassStep, work: FrameWork): DeviceDraw {
  const { draw } = pass
  const number = (value: number | Input | undefined, fallback: number, field: string) =>
    value === undefined ? fallback : amount(value, step.inputs, [pass.id, 'draw', field])
  switch (draw.kind) {
    case 'fullscreen':
      return { kind: 'vertices', count: 3, instances: 1 }
    case 'vertices':
      return {
        kind: 'vertices',
        count: number(draw.count, 0, 'count'),
        instances: number(draw.instances, 1, 'instances'),
      }
    case 'indexed':
      return {
        kind: 'indexed',
        count: number(draw.count, 0, 'count'),
        first: number(draw.first, 0, 'first'),
        instances: number(draw.instances, 1, 'instances'),
      }
    case 'indirect':
    case 'indirectVertices': {
      const args = bufferAt(work.storage(draw.args), sourceCopy(step, draw.args), draw.args)
      const indexed = draw.kind === 'indirect'
      // Materials of a set each draw their own records.
      if (pass.materials !== undefined && material !== null) {
        const range = (what: 'first' | 'count') =>
          number({ kind: 'input', id: rangeInput(pass.materials!, material, what) }, 0, what)
        return { kind: 'indirect', args, first: range('first'), count: range('count'), indexed }
      }
      return {
        kind: 'indirect',
        args,
        first: draw.kind === 'indirect' ? number(draw.first, 0, 'first') : 0,
        count: number(draw.count, 0, 'count'),
        indexed,
      }
    }
  }
}

function countDraw(draw: DeviceDraw, pass: RasterPass, work: FrameWork) {
  const { count } = work
  const add = (vertices: number, instances: number) => {
    count.instances += instances
    if (pass.topology === undefined || pass.topology === 'triangles')
      count.triangles += Math.floor(vertices / 3) * instances
    else if (pass.topology === 'triangle-strip') count.triangles += Math.max(0, vertices - 2) * instances
  }
  if (draw.kind !== 'indirect') {
    count.calls++
    return add(draw.count, draw.instances)
  }
  count.calls += draw.count
  const { args } = pass.draw as { args: Id }
  const records = work.storage(args)?.records
  const words = draw.indexed ? 5 : 4
  for (let i = draw.first; i < draw.first + draw.count; i++)
    if (records && (i + 1) * words <= records.length) add(records[i * words], records[i * words + 1])
    else count.unknown++
}

/** Finds the resource behind every binding of a program. */
function bind(
  planned: PlannedPass,
  step: PassStep,
  program: LinkedProgram,
  work: FrameWork,
  part: Part | null,
): (Bound | null)[] {
  return program.bindings.map((binding): Bound | null => {
    switch (binding.kind) {
      case 'view':
        return { kind: 'uniform', bytes: work.viewBlock(step) }
      case 'uniforms':
        return { kind: 'uniform', bytes: uniforms(binding, planned, step, part) }
      case 'draw':
        return null
      case 'sampler':
        return { kind: 'sampler', sampler: binding.sampler }
      case 'texture':
      case 'buffer': {
        const read = step.reads[binding.read]
        if (!read) return work.placeholders.bind(binding)
        const storage = work.storage(read.resource)
        if (binding.kind === 'buffer')
          return { kind: 'buffer', buffer: bufferAt(storage, read.copy, read.resource) }
        const { mip } = planned.reads[binding.read].read
        const copy = binding.copy === 'next' ? read.next : read.copy
        return {
          kind: 'texture',
          texture: textureAt(storage, copy, read.resource),
          ...(mip !== undefined && { mip }),
        }
      }
      case 'storageBuffer': {
        const { resource, copy } = step.writes[binding.write]
        const storage = work.storage(resource)
        // From now on only the GPU knows what the records say.
        if (storage) storage.records = undefined
        return { kind: 'buffer', buffer: bufferAt(storage, copy, resource) }
      }
      case 'storageTexture': {
        const { resource, copy } = step.writes[binding.write]
        const { write } = planned.writes[binding.write]
        return {
          kind: 'storageTexture',
          target: {
            texture: textureAt(work.storage(resource), copy, resource),
            mip: write.mip ?? 0,
            // Arrays and volumes are bound whole, and the shader names the layer.
            layer: binding.shape === '2d' ? (write.layer ?? 0) : 0,
          },
        }
      }
    }
  })
}

function uniforms(
  { layout, values }: Extract<Binding, { kind: 'uniforms' }>,
  planned: PlannedPass,
  step: PassStep,
  part: Part | null,
): Uint8Array {
  const packed: Record<string, PackValue> = {}
  for (const { name } of layout.fields) {
    const declared: Uniform | undefined = values[name]
    const value =
      step.uniforms[name] ??
      (declared ? resolve(declared.value, step, planned, name) : special(name, planned, step, part))
    if (value !== undefined) packed[name] = value
  }
  return packUniforms(layout, packed)
}
const resolve = (value: Value | Input, step: PassStep, planned: PlannedPass, name: string) => {
  if (typeof value !== 'object' || !('kind' in value)) return value
  if (!Object.hasOwn(step.inputs, value.id))
    throw fault(
      'missingInput',
      [planned.pass.id, 'uniforms', name],
      `The host did not supply the input ${value.id}.`,
      {
        input: value.id,
      },
    )
  return step.inputs[value.id]
}
/** Uniforms that the linker declared for the host to fill in. */
function special(
  name: string,
  planned: PlannedPass,
  step: PassStep,
  part: Part | null,
): PackValue | undefined {
  if (part) {
    if (name === 'part_origin') return part.origin
    if (name === 'part_size') return part.size
    if (name === 'target_size') return part.target
  }
  const [, what, as] = /^(valid|mix|scale)_(.+)$/.exec(name) ?? []
  if (!what) return undefined
  const at = planned.reads.findIndex(({ read }) => read.as === as)
  const read: StepRead | null | undefined = step.reads[at]
  if (what === 'valid') return read?.valid ? 1 : 0
  if (what === 'mix') return read?.mix ?? 0
  return read?.scale ?? 1
}

function clear(step: Extract<Step, { kind: 'clear' }>, work: FrameWork) {
  const storage = work.storage(step.resource)
  if (storage?.shape.kind === 'buffer') {
    const { bytes } = storage.shape.description
    const words = new Uint32Array(bytes / 4).fill(step.value[0] ?? 0)
    return work.fill(storage, step.copy, { kind: 'buffer', offset: 0 }, words)
  }
  const { texture, size } = textureOf(step.resource, work)
  const handle = textureAt(storage, step.copy, step.resource)
  const depth = texture.format.startsWith('depth')
  const range = (only: number | null, count: number) =>
    only === null ? Array.from({ length: count }, (_, i) => i) : [only]
  for (const mip of range(step.mip, size.mips)) {
    const [width, height, layers] = mipExtent(texture, size, mip)
    for (const layer of range(step.layer, layers)) {
      const target = { texture: handle, mip, layer }
      if (!handle.description.render) {
        if (step.value.some((value) => value !== 0))
          throw fault(
            'clear',
            ['resources', step.resource],
            `${texture.format} can only be cleared to 0.`,
            {
              resource: step.resource,
            },
          )
        const zeros = new Uint8Array(width * height * formatInfo[texture.format].bytes)
        const region = { x: 0, y: 0, width, height }
        work.fill(storage!, step.copy, { kind: 'texture', mip, layer, region }, zeros)
        continue
      }
      work.encoder.raster({
        label: `clear ${step.resource}`,
        colors: depth ? [] : [{ ...target, load: 'clear', clear: color(step.value) }],
        ...(depth && {
          depth: { ...target, load: 'clear', clear: step.value[0] ?? 0, write: true },
        }),
        viewport: { x: 0, y: 0, width, height },
        batches: [],
      })
    }
  }
}

/** Copies the mip and layer that `part` names on either side, or everything. The planner has checked
 * that both sides have the same size. */
function copy(
  fromId: Id,
  from: number,
  toId: Id,
  to: number,
  work: FrameWork,
  part: Readonly<{ from: Partial<Read>; to: Partial<Write> }> = { from: {}, to: {} },
) {
  const [source, target] = [work.storage(fromId), work.storage(toId)]
  if (source?.shape.kind === 'buffer' && target?.shape.kind === 'buffer') {
    const bytes = Math.min(source.shape.description.bytes, target.shape.description.bytes)
    target.records = source.records?.slice(0, bytes / 4)
    return work.encoder.copyBuffer(bufferAt(source, from, fromId), bufferAt(target, to, toId), bytes)
  }
  const { texture, size } = textureOf(fromId, work)
  const { size: other } = textureOf(toId, work)
  const [a, b] = [textureAt(source, from, fromId), textureAt(target, to, toId)]
  const one = part.from.mip !== undefined || part.to.mip !== undefined
  const single = part.from.layer !== undefined || part.to.layer !== undefined
  for (let i = 0; i < (one ? 1 : Math.min(size.mips, other.mips)); i++) {
    const [width, height, layers] = mipExtent(texture, size, part.from.mip ?? i)
    work.encoder.copyTexture(
      { texture: a, mip: part.from.mip ?? i, layer: part.from.layer ?? 0 },
      { texture: b, mip: part.to.mip ?? i, layer: part.to.layer ?? 0 },
      width,
      height,
      single ? 1 : layers,
    )
  }
}
