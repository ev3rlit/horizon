import { z } from 'zod'
import { id } from '../identifier.js'
import { timeUnit, type Seconds } from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { measureSchema, quantity, rangeSchema, type Range, type Measure } from '../units/index.js'

const parameterUnits = z.enum(['Hz', 'ratio', 'normalized'])
type AudioUnit = z.infer<typeof parameterUnits>
export const audioControlSchema = z.strictObject({
  kind: z.literal('control'),
  id,
  range: rangeSchema.extend({ unit: parameterUnits }),
  tau: timeUnit,
})
const parameter = z.union([audioControlSchema, measureSchema])
const stage = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lowpass'), value: parameter, resonanceDb: z.number() }),
  z.strictObject({ kind: z.literal('pan'), value: parameter }),
  z.strictObject({ kind: z.literal('gain'), value: parameter }),
])
const recording = z.strictObject({ kind: z.literal('sampleSource'), asset: id, loop: z.boolean() })
const sum = z.strictObject({ kind: z.literal('mix'), inputs: z.array(id).nonempty() })
const connection = z.strictObject({
  kind: z.literal('bus'),
  id,
  input: z.discriminatedUnion('kind', [recording, sum]),
  stages: z.array(stage),
})
const output = z.strictObject({
  kind: z.literal('speaker'),
  id,
  input: sum,
  gain: z.number().min(0).max(1),
  attack: timeUnit,
  release: timeUnit,
})
const entry = z.discriminatedUnion('kind', [connection, output])
const replace = z.strictObject({ kind: z.literal('replaceBus'), bus: entry })
const remove = z.strictObject({ kind: z.literal('removeBus'), id })
type RawBus = z.infer<typeof connection>
type RawPart =
  | RawBus
  | Speaker
  | z.infer<typeof replace>
  | z.infer<typeof remove>
  | {
      kind: 'audioGraph'
      id: string
      version: 1
      parts: RawPart[]
    }
export const audioGraphSchema = z.strictObject({
  kind: z.literal('audioGraph'),
  version: z.literal(1),
  id,
  get parts(): z.ZodType<RawPart[]> {
    return items
  },
})
const items = z.array(
  z.discriminatedUnion('kind', [connection, output, replace, remove, audioGraphSchema]),
)

export type AudioControl<U extends AudioUnit = AudioUnit> = Readonly<{
  kind: 'control'
  id: string
  range: Range<U>
  tau: Seconds
}>
export type AudioParameter<U extends AudioUnit = AudioUnit> = Measure<U> | AudioControl<U>
export type AudioStage =
  | { kind: 'gain'; value: AudioParameter<'normalized'> }
  | { kind: 'pan'; value: AudioParameter<'ratio'> }
  | { kind: 'lowpass'; value: AudioParameter<'Hz'>; resonanceDb: number }
export type AudioBus = Omit<RawBus, 'stages'> & { stages: AudioStage[] }
export type Speaker = z.infer<typeof output>
export type AudioPart =
  | AudioGraph
  | AudioBus
  | Speaker
  | { kind: 'replaceBus'; bus: AudioBus | Speaker }
  | z.infer<typeof remove>
export type AudioGraph = { kind: 'audioGraph'; version: 1; id: string; parts: AudioPart[] }
const zero = 0 as Seconds

/** Tau is the response time constant, independent per use of a control.
 * Zero means an immediate change. The range is shared by all uses. */
export const control = <U extends AudioUnit>(
  id: string,
  range: Range<U>,
  tau: Seconds = zero,
): AudioControl<U> => ({
  kind: 'control',
  id,
  range,
  tau,
})
export const lowpass = (cutoff: AudioParameter<'Hz'>, resonanceDb = 0): AudioStage => ({
  kind: 'lowpass',
  value: cutoff,
  resonanceDb,
})
export const pan = (position: number | AudioParameter<'ratio'>): AudioStage => ({
  kind: 'pan',
  value: typeof position === 'number' ? quantity('ratio', position) : position,
})
export const gain = (level: number | AudioParameter<'normalized'>): AudioStage => ({
  kind: 'gain',
  value: typeof level === 'number' ? quantity('normalized', level) : level,
})
export const sampleSource = (asset: string): z.infer<typeof recording> => ({
  kind: 'sampleSource',
  asset,
  loop: false,
})
export const looping = (asset: string): z.infer<typeof recording> => ({
  ...sampleSource(asset),
  loop: true,
})
export const mix = (...inputs: Part<string>[]): z.infer<typeof sum> => ({
  kind: 'mix',
  inputs: inputs.flat(),
})
export const bus = (id: string, input: AudioBus['input'], ...stages: Part<AudioStage>[]): AudioBus => ({
  kind: 'bus',
  id,
  input,
  stages: stages.flat(),
})
export const speaker = (
  id: string,
  input: Speaker['input'],
  gain = 1,
  attack: Seconds = zero,
  release: Seconds = zero,
): Speaker => ({
  kind: 'speaker',
  id,
  input,
  gain,
  attack,
  release,
})
export const removeBus = (id: string) => ({ kind: 'removeBus' as const, id })
export const replaceBus = (bus: AudioBus | Speaker) => ({ kind: 'replaceBus' as const, bus })
export const audioGraph = (id: string, ...parts: Part<AudioPart>[]): AudioGraph => ({
  kind: 'audioGraph',
  version: 1,
  id,
  parts: parts.flat(),
})
export const audioGraphResult = (id: string, ...parts: ResultPart<AudioPart>[]) =>
  withParts<AudioPart, AudioGraph>(
    parts,
    (items) => audioGraphSchema.parse(audioGraph(id, items)) as AudioGraph,
  )
