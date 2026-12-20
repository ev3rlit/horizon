import { z } from 'zod'
import {
  audioControl,
  audioGraphSchema,
  audioSpeaker,
  sampleConnection,
  compileAudioGraphResult,
  inspectAudioGraph,
  sampleControls,
  type AudioGraphPlan,
} from './core-audio-graph.js'
import { editSchemas, sourceSpan } from './declaration-edits.js'
import { located, readOperand, readSource, type Source } from './input.js'
import { locationSchema, remapSource } from './locations.js'
import { unwrap, type Environment } from './protocol.js'

const id = audioGraphSchema.shape.id
const source = locationSchema.shape.source
const slot = z.int().nonnegative()
const inputs = z.array(slot).nonempty()
const { attack, release, gain } = audioSpeaker.shape
const setting = z.union([z.number(), z.strictObject({ slot, tau: audioControl.shape.tau })])
const stage = z.union([
  z.strictObject({ kind: z.enum(['gain', 'pan']), value: setting }),
  z.strictObject({ kind: z.literal('lowpass'), value: setting, resonanceDb: z.number() }),
])
const bus = z.strictObject({
  id,
  input: z.union([sampleConnection, z.strictObject({ kind: z.literal('mix'), inputs })]),
  stages: z.array(stage),
  source,
})
const speaker = z.strictObject({ id, gain, inputs, attack, release, source })
const control = z.strictObject({ id, range: audioControl.shape.range, source })
const edits = editSchemas(id)
export const audioSummary = z.strictObject({
  id,
  buses: z.array(bus),
  output: speaker,
  unused: z.array(id),
  controls: z.array(control),
  assets: z.array(id),
  steps: edits.steps,
}) satisfies z.ZodType<ReturnType<typeof inspectAudioGraph>>
export const audioLocations = audioSummary.extend({
  buses: z.array(bus.extend({ source: sourceSpan })),
  output: speaker.extend({ source: sourceSpan }),
  controls: z.array(control.extend({ source: sourceSpan })),
  steps: edits.locatedSteps,
})

export async function prepareGraph(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return { doc, plan: doc.interpret((raw) => unwrap(compileAudioGraphResult(raw))) }
}

export async function sampleGraph(env: Environment, plan: AudioGraphPlan, file: string) {
  const controls = await readOperand(env, file, 'input')
  const project = remapSource(controls.diagnose, controls.diagnose, (path) =>
    path[0] === 'controls' ? path.slice(1) : undefined,
  )
  return located(project, () => unwrap(sampleControls(plan, controls.value)))
}
