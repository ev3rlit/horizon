import { z } from 'zod'
import { audioGraphSchema, sampleControls, type AudioGraphPlan } from './core-audio-graph.js'
import { EngineFault } from './core.js'
import { prepareGraph } from './audio-plan.js'
import { passThrough } from './contracts.js'
import { comparisonInputs, readOperand, source } from './input.js'
import { elapsed } from './program.js'
import { inputFile, text, reject, type Environment } from './protocol.js'

// A bounded JSON readback. A stereo take of 65536 frames, even at the
// longest float32 decimal spellings, still fits a 4 MiB input document.
const frames = z.int().positive().max(65536)
const rate = z.int().positive()
const channels = z.int().min(1).max(2)
const levels = z.record(audioGraphSchema.shape.id, z.number())
export const updates = z.array(
  z.strictObject({
    at: z.number().nonnegative().describe('Absolute time in seconds'),
    controls: levels,
    immediate: z.boolean().optional(),
  }),
)
export const renderArgs = z.strictObject({
  ...source,
  frames,
  sampleRate: rate.describe('Frames per second (default 48000)').optional(),
  channels: channels.describe('One or two output channels (default two)').optional(),
  input: inputFile(
    'Initial control values by ID (- for stdin), required for a graph with controls',
  ).optional(),
  updates: inputFile('Ordered changes of all controls by absolute time (- for stdin)').optional(),
  at: text.describe('Start time in seconds or as a duration (default 0)').optional(),
  fadeAt: text.describe('Fade start time in seconds or as a duration').optional(),
  fadeDuration: text.describe('Fade duration (default speaker release)').optional(),
  emit: z
    .enum(['report', 'pcm', 'render'])
    .describe('Render report (default), planar PCM or both')
    .optional(),
  passThrough,
})
export const renderReport = z.strictObject({
  id: audioGraphSchema.shape.id,
  assets: z.array(audioGraphSchema.shape.id),
  frames,
  sampleRate: rate,
  channels,
  updates: z.int().nonnegative(),
  peak: z.number().nonnegative(),
  overloads: z.int().nonnegative(),
})

function validate(plan: AudioGraphPlan, input: unknown, index?: number) {
  const result = sampleControls(plan, input)
  if (!result.ok) {
    const { error } = result
    const path = index === undefined ? error.path.slice(1) : [index, ...error.path]
    throw new EngineFault({ ...error, path })
  }
  return levels.parse(input)
}

export async function prepareRender(env: Environment, args: z.output<typeof renderArgs>) {
  const files = comparisonInputs(env)
  const { doc, plan } = await prepareGraph(files, args)
  const at = args.at ? elapsed(args.at, undefined, ['arguments', 'at']) : 0
  const fadeAt = args.fadeAt ? elapsed(args.fadeAt, undefined, ['arguments', 'fadeAt']) : undefined
  const duration = args.fadeDuration
    ? elapsed(args.fadeDuration, undefined, ['arguments', 'fadeDuration'])
    : undefined
  if (!args.input && plan.controls.length)
    reject('input.required', ['arguments', 'input'], '제어가 있는 그래프에 초기값을 지정하세요.')
  const initial = args.input
    ? (await readOperand(files, args.input, 'input')).interpret((value) => validate(plan, value))
    : {}
  const changes = args.updates ? await readOperand(files, args.updates, 'updates') : undefined
  const events =
    changes?.interpret((raw) => {
      const rows = updates.parse(raw)
      for (const [i, row] of rows.entries()) validate(plan, row.controls, i)
      return rows
    }) ?? []
  return { doc, plan, initial, changes, events, at, fadeAt, duration }
}
