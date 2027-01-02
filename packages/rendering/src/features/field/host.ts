import type { HostContext, HostModule } from '../../host/types'
import { immutableInput } from '../../host/context'
import { fail } from '../../ir/fault'
import type { ColorFormat, Feature, Id, Plan, Slot } from '../../ir/types'
import { hashText } from '../../shader/hash'
import { toHalf } from '../common/half'
import { fieldFeatureId, splitGrid } from './declare'
import { fieldRecordSchema, type FieldRecord } from '../../ir/field-record'
import { canonical } from '../../ir/data'
import { runProgram } from './evaluate'
import type { FieldEnvironment, FieldPlace, FieldValue } from './node'
import { rasterModuleId } from './operators'
import { planReuse, createRaster, type Raster, type Region } from './raster'

/** A raster, or a function that finds the one for the world of a view. */
export type RasterSource = Raster | ((context: HostContext) => Raster)
type Sent = { raster: Raster; generation: number | null }
type State = {
  sent: Map<Id, Sent>
  /** Counts the rasters that were seen under an id, for whoever derives something from them. */
  versions: Map<Id, { raster: Raster; count: number }>
}

/** Finds the raster again to which the numbers of an input belong, with the record of its edits. */
const sources = new WeakMap<object, Raster>()
/** Returns a raster of `fieldHost` for another host module. Edits can be told by `changedRegion`. */
export function hostRaster(context: HostContext, id: Id): Raster {
  const prefix = rasterModuleId(id)
  const data = context.input(`${prefix}.data`) as Float32Array
  const known = sources.get(data)
  if (known) return known
  const [columns, rows, channels, spacing, x, z] = context.input(`${prefix}.shape`) as number[]
  const made = createRaster({ columns, rows, spacing, origin: [x, z] }, data, channels)
  sources.set(data, made)
  return made
}

const inputPattern = /^field\.raster\.(.+)\.(data|shape|cell|local|scale|version)$/

/** Supplies rasters to `rasterFeature`, to `terrain` and to `hostField`. Give it to `createRenderer`
 * beside `sceneHost`. When a function returns an edited raster, only what differs is uploaded. */
export function fieldHost(
  options: Readonly<{ rasters?: Readonly<Record<Id, RasterSource>> }> = {},
): HostModule {
  const { rasters = {} } = options
  const stateOf = (context: HostContext) =>
    context.state('world', (): State => ({ sent: new Map(), versions: new Map() }))
  const find = (id: Id, context: HostContext): Raster | null => {
    if (!Object.hasOwn(rasters, id)) return null
    const source = rasters[id]
    return typeof source === 'function' ? source(context) : source
  }
  const versionOf = (id: Id, raster: Raster, context: HostContext) => {
    const { versions } = stateOf(context)
    const known = versions.get(id)
    if (known?.raster === raster) return known.count
    const count = (known?.count ?? 0) + 1
    versions.set(id, { raster, count })
    return count
  }
  return {
    id: 'field',
    input(id, context) {
      const [, name, what] = inputPattern.exec(id) ?? []
      const raster = name === undefined ? null : find(name, context)
      if (!raster) return undefined
      const { columns, rows, channels, spacing, origin } = raster
      switch (what) {
        case 'data':
          sources.set(raster.data, raster)
          // editRaster publishes new storage. Keeping this identity also keeps
          // the edit history used by hostRaster when a display group stages.
          return immutableInput(context, id, raster.data)
        case 'version':
          return versionOf(name, raster, context)
        case 'shape':
          return [columns, rows, channels, spacing, ...origin]
        default:
          return splitGrid(raster)[what as 'cell' | 'local' | 'scale']
      }
    },
    sizes: Object.fromEntries(
      Object.keys(rasters).map((id) => [
        id,
        (context: HostContext) => {
          const { columns, rows } = find(id, context)!
          return { width: columns, height: rows, depth: 1 }
        },
      ]),
    ),
    operations: {
      'field.upload': (context) => {
        for (const { resource: id } of context.running!.pass.writes ?? []) {
          const raster = find(id, context)
          if (!raster)
            fail(
              'missingRaster',
              ['rasters', id],
              `Nobody supplies the raster ${id}. Give it to fieldHost({ rasters })`,
              { id, known: Object.keys(rasters) },
              'runtime',
            )
          const { sent } = stateOf(context)
          const before = sent.get(id)
          const generation = context.generation(id)
          const known = before?.generation === generation ? before.raster : null
          const { missing, fresh } = planReuse(raster, known)
          context.measure(
            'render.field.reused',
            fresh.reduce((n, p) => n + p.width * p.height, 0),
          )
          for (const region of missing) {
            const resource = context.resource(id)
            const texels = texelsOf(raster, region, resource as { format: ColorFormat })
            context.writeTexture(id, region, texels)
            context.measure('render.field.uploadBytes', texels.byteLength)
            context.measure('render.field.uploaded', region.width * region.height)
          }
          context.afterSubmit(() => sent.set(id, { raster, generation }))
        }
      },
    },
  }
}

/** Copies a region in the format of a texture, whose rows follow each other without gaps. */
function texelsOf(raster: Raster, region: Region, { format }: { format: ColorFormat }) {
  const { x, y, width, height } = region
  const channels = format.startsWith('rgba') ? 4 : format.startsWith('rg') ? 2 : 1
  const count = width * height * channels
  const out = format.includes('32float')
    ? new Float32Array(count)
    : format.includes('16float')
      ? new Uint16Array(count)
      : new Uint8Array(count)
  const store = format.includes('32float')
    ? (value: number) => value
    : format.includes('16float')
      ? toHalf
      : (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255)
  for (let j = 0, k = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const from = ((y + j) * raster.columns + x + i) * raster.channels
      for (let c = 0; c < channels; c++)
        out[k++] = c < raster.channels ? store(raster.data[from + c]) : 0
    }
  return out
}

// ---------------------------------------------------------------- for other host modules

/** A field of the running document on the CPU. */
export type FieldSampler = Readonly<{
  /** Evaluates it at a place of the world, m. */
  at(x: number, y: number, z: number, width?: number): FieldValue
  /** Numbers per place. */
  width: number
  range: readonly [number, number]
  unit: string | null
  /** Text that changes whenever the values may have changed. */
  version: string
}>

const records = new WeakMap<Feature, FieldRecord>()
const recordOf = (feature: Feature): FieldRecord => {
  const known = records.get(feature)
  if (known) return known
  const made = fieldRecordSchema.parse(JSON.parse(String(feature.parameters.declaration.value)))
  records.set(feature, made)
  return made
}

/** Inputs that the slots of `environmentSlots` answer while nothing fills them. */
const even: Readonly<Record<Id, Id>> = {
  'environment.moisture': 'environment.moisture',
  'environment.wetness': 'environment.wetness',
  'environment.snow': 'environment.snow',
  'environment.temperature': 'environment.temperature',
  'environment.wind': 'weather.wind',
}
/** Reads fallbacks of one number, such as `return vec4f(0.0);`. */
function constantOf(slot: Slot): FieldValue | null {
  const [, size, value] =
    /^\s*return (?:vec(\d)f\()?(-?[\d.]+(?:e-?\d+)?)\)?;\s*$/.exec(slot.fallback) ?? []
  if (value === undefined) return null
  return size ? new Array<number>(Number(size)).fill(Number(value)) : Number(value)
}

type SelectedFields = {
  slots: Map<Id, Slot>
  owners: Map<Id, { feature: Feature; field?: FieldRecord }>
}
const selected = new WeakMap<Plan, SelectedFields>()
const fingerprints = new WeakMap<FieldRecord, string>()
function selectedFields(plan: Plan) {
  const known = selected.get(plan)
  if (known) return known
  const result: SelectedFields = { slots: new Map(), owners: new Map() }
  for (const [i, feature] of plan.document.features.entries()) {
    const impl = feature.implementations.find((item) => item.id === plan.selected[i].implementation)!
    for (const slot of impl.slots ?? []) result.slots.set(slot.id, slot)
    for (const { fills, field } of impl.modules ?? [])
      if (fills) result.owners.set(fills, { feature, field })
  }
  selected.set(plan, result)
  return result
}

/** Finds the field that answers a slot in the document of a view, for host modules that place or
 * move things. Null means that only shaders know the values: the slot is missing, or something
 * other than `declareField` and `bakeField` fills it. Ask again in every frame. */
export function hostField(context: HostContext, id: Id): FieldSampler | null {
  return sampleField(context, id, new Set())
}
function sampleField(context: HostContext, id: Id, visiting: Set<Id>): FieldSampler | null {
  if (visiting.has(id)) fail('fieldCycle', ['slots', id], 'A field reads itself', { id }, 'runtime')
  const { owners, slots } = selectedFields(context.plan)
  const owner = owners.get(id)
  const found = owner?.feature
  if (!found || (!owner?.field && !(found.id === fieldFeatureId(id) && found.parameters.declaration))) {
    const slot = slots.get(id)
    if (!slot || owner) return null
    const value = Object.hasOwn(even, id) ? (context.input(even[id]) as FieldValue) : constantOf(slot)
    if (value === null) return null
    const numbers = typeof value === 'number' ? [value] : value
    return {
      at: () => value,
      width: numbers.length,
      range: [Math.min(...numbers), Math.max(...numbers)],
      unit: slot.unit ?? null,
      version: `even ${numbers.join(' ')}`,
    }
  }
  visiting.add(id)
  const record = owner?.field ?? recordOf(found)
  const fingerprint = fingerprints.get(record) ?? hashText(canonical(record))
  fingerprints.set(record, fingerprint)
  const versions = [`${found.version} ${fingerprint}`]
  let known = true
  const environment: FieldEnvironment = {
    input: (name) => {
      const input = context.input(name) as FieldValue
      const value = typeof input === 'number' ? input : Array.from(input)
      versions.push(String(value))
      return value
    },
    raster: (name) => {
      versions.push(`${name} ${String(context.input(`${rasterModuleId(name)}.version`))}`)
      return hostRaster(context, name)
    },
    slot: (name) => {
      const sampler = sampleField(context, name, visiting)
      if (!sampler) {
        known = false
        return () => 0
      }
      versions.push(sampler.version)
      return ({ x, y, z, width }) => sampler.at(x, y, z, width)
    },
  }
  const run = runProgram(record.program, environment)
  visiting.delete(id)
  if (!known) return null
  const { area, range, sampling } = record
  const cut = (value: number) => Math.min(Math.max(value, range[0]), range[1])
  const clampTo = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)
  return {
    at(x, y, z, width = sampling) {
      const place: FieldPlace = area
        ? { x: clampTo(x, area[0], area[2]), y, z: clampTo(z, area[1], area[3]), width }
        : { x, y, z, width }
      const value = run(place)
      return typeof value === 'number' ? cut(value) : value.map(cut)
    },
    width: record.width,
    range,
    unit: record.unit,
    version: versions.join('|'),
  }
}
