import { z } from 'zod'
import {
  compileMusicResult,
  compileSoundtrackResult,
  inspectMusic,
  musicSchema,
  maxStems,
  soundtrackSchema,
} from './core-audio.js'
import { editSchemas, sourceSpan } from './declaration-edits.js'
import { readSource, type Source } from './input.js'
import { locationSchema } from './locations.js'
import { unwrap, type Environment } from './protocol.js'

const id = musicSchema.shape.id
const path = locationSchema.shape.source
const scope = z.enum(['stem', 'route'])
const edits = editSchemas(id)
const stem = z.strictObject({ id, source: path })
const route = stem.extend({
  entity: id.optional(),
  target: z.int().nonnegative().lt(maxStems),
  duration: soundtrackSchema.shape.outputs.element.shape.time,
})
export const musicSummary = z.strictObject({
  id,
  stems: z.array(stem).nonempty().max(maxStems),
  routes: z.array(route),
  steps: z.array(edits.steps.element.extend({ scope })),
}) satisfies z.ZodType<ReturnType<typeof inspectMusic>>
export const musicLocations = musicSummary.extend({
  stems: z
    .array(stem.extend({ source: sourceSpan }))
    .nonempty()
    .max(maxStems),
  routes: z.array(route.extend({ source: sourceSpan })),
  steps: z.array(edits.locatedSteps.element.extend({ scope })),
})

export async function prepareMusic(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return { doc, plan: doc.interpret((raw) => unwrap(compileMusicResult(raw))) }
}

export async function prepareSoundtrack(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return { doc, plan: doc.interpret((raw) => unwrap(compileSoundtrackResult(raw))) }
}
