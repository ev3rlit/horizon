// The public audio graph and its nested declaration types. Discover the
// recursive alternatives from DSL values instead of hard-coding union indices.
import { z } from 'zod'
import { normalized } from '../../../src/engine/units/index.js'
import {
  audioGraphSchema,
  bus,
  control,
  gain,
  looping,
  mix,
  speaker,
  type AudioGraph,
  type AudioGraphPlan,
  type AudioPart,
  type AudioStage,
  type AudioControl,
} from '../../../src/engine/audio/index.js'
import { memberFor, objectSchema, variant } from './schema-variants.js'

export { audioGraphSchema, bus, looping, mix, speaker, type AudioPart, type AudioGraphPlan }
export {
  audioGraphResult,
  sampleSource,
  replaceBus,
  removeBus,
  compileAudioGraphResult,
  inspectAudioGraph,
} from '../../../src/engine/audio/index.js'
export const audioParts = audioGraphSchema.shape.parts as z.ZodArray<z.ZodType<AudioPart>>
export const audioBus = variant(audioParts.element, bus('air', looping('wind')))
export const audioSpeaker = variant(audioParts.element, speaker('out', mix('air')))
export const mixInputs = objectSchema(audioSpeaker.shape.input).shape.inputs
export function parseGraph(raw: unknown) {
  return audioGraphSchema.parse(raw) as AudioGraph
}

export const sampleConnection = variant(audioBus.shape.input, looping('wind'))
export const audioStages = audioBus.shape.stages as z.ZodArray<z.ZodType<AudioStage>>
const parameter = variant(audioStages.element, gain(1)).shape.value
export const audioControl = objectSchema(
  memberFor(parameter, control('level', normalized())) as z.ZodType<AudioControl>,
)

// sample checks the untrusted value itself. Preserve its issue phase and
// controls prefix even for malformed objects and missing parameters.
export function sampleControls(plan: AudioGraphPlan, raw: unknown) {
  return plan.sample(raw as Readonly<Record<string, number>>)
}
