import { z } from 'zod'
import { compileAudioGraph, audioControlSchema } from './audio/index.js'
import { audioForms } from './audio/forms.js'
import { sourceSpanSchema, type SourceSpan } from './diagnostics.js'
import { id } from './identifier.js'
import { ok, type Result, type SourcePath } from './result.js'

const located = z.strictObject({ id, source: sourceSpanSchema })
const references = z.array(located).nonempty()
const duration = z.number().nonnegative()
const level = z.number().min(0).max(1)
const stage = z.strictObject({
  source: sourceSpanSchema,
  value: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('constant'), value: z.number(), source: sourceSpanSchema }),
    z.strictObject({
      kind: z.literal('control'),
      slot: z.int().nonnegative(),
      tau: duration,
      source: sourceSpanSchema,
    }),
  ]),
})
export const audioGraphReviewSchema = z.strictObject({
  id,
  assets: z.array(id).nonempty(),
  unused: z.array(located),
  controls: z.array(
    located.extend({ range: audioControlSchema.shape.range, value: z.number().optional() }),
  ),
  buses: z
    .array(
      located.extend({
        input: z.discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('sampleSource'),
            asset: id,
            loop: z.boolean(),
            source: sourceSpanSchema,
          }),
          z.strictObject({ kind: z.literal('mix'), inputs: references }),
        ]),
        stages: z.array(
          z.discriminatedUnion('kind', [
            stage.extend({ kind: z.literal('lowpass'), resonanceDb: z.number() }),
            stage.extend({ kind: z.literal('pan') }),
            stage.extend({ kind: z.literal('gain') }),
          ]),
        ),
      }),
    )
    .nonempty(),
  output: located.extend({ inputs: references, gain: level, attack: duration, release: duration }),
})
export type AudioGraphReview = z.infer<typeof audioGraphReviewSchema>

/** Show the effective route after edits, retaining the location of each
 * occurrence separately. Live targets come only from an explicit snapshot.
 * Neither validation nor preview needs buffers or an audio device. */
export function reviewAudioGraph(
  doc: unknown,
  locate: (path: SourcePath) => SourceSpan,
  controls?: Readonly<Record<string, number>>,
): Result<AudioGraphReview> {
  const plan = compileAudioGraph(doc)
  const sample = controls === undefined ? undefined : plan.sample(controls)
  if (sample && !sample.ok) return sample
  const ref = (id: string, path: SourcePath) => ({ id, source: locate([...path, 'id']) })
  const inputs = (indices: readonly number[], path: SourcePath) =>
    indices.map((slot, i) => ({
      id: plan.buses[slot].id,
      source: locate([...path, 'input', 'inputs', i]),
    }))
  const last = new Map(plan.steps.map((s) => [s.id, s]))
  const { output } = plan
  return ok<AudioGraphReview>({
    id: plan.ir.id,
    assets: [...plan.assets],
    controls: plan.controls.map(({ id, range, source }, i) => ({
      id,
      range,
      source: locate(source),
      ...(sample && { value: sample.value[i] }),
    })),
    unused: plan.unused.map((id) => {
      const step = last.get(id)!
      return ref(
        id,
        step.kind === 'replace' ? [...step.source, audioForms.replaceBus.field] : step.source,
      )
    }),
    buses: plan.buses.map(({ id, input, source, stages }) => ({
      ...ref(id, source),
      input:
        input.kind === 'mix'
          ? { kind: input.kind, inputs: inputs(input.inputs, source) }
          : { ...input, source: locate([...source, 'input', 'asset']) },
      stages: stages.map((op, i) => {
        const path = [...source, 'stages', i]
        const at = locate([...path, 'kind'])
        const value =
          typeof op.value === 'number'
            ? { kind: 'constant' as const, value: op.value, source: locate([...path, 'value']) }
            : { kind: 'control' as const, ...op.value, source: locate([...path, 'value', 'id']) }
        return { ...op, source: at, value }
      }),
    })),
    output: {
      ...ref(output.id, output.source),
      inputs: inputs(output.inputs, output.source),
      gain: output.gain,
      attack: output.attack,
      release: output.release,
    },
  })
}
