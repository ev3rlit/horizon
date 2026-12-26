import { z } from 'zod'
import { freeze } from '../declarations.js'
import { programSchema, valueSchema } from './record-language.js'
import { compileRecords, type Getter, type Ports, type RecordOptions } from './record-plan.js'

export const pipelineSchema = z.strictObject({
  value: valueSchema,
  data: programSchema.shape.data.optional(),
  views: programSchema.shape.views.optional(),
})
export type Pipeline = z.infer<typeof pipelineSchema>
const unavailable = (): never => {
  throw Error('Read-only query')
}
/** Link a validated read-only query without opening it. Every session opened
 * from the same link owns its frames and counters. */
export function linkQuery(ir: Pipeline, ports: Ports = {}, options: RecordOptions = {}) {
  if (ir.views && Object.hasOwn(ir.views, 'result')) throw Error('Reserved view name result')
  const plan = compileRecords(
    'Query',
    {},
    {
      data: ir.data ?? {},
      views: { ...ir.views, result: ir.value },
      commands: {},
    },
    ports,
    options,
  )
  return {
    analysis: freeze(plan.analysis),
    dependencies: freeze(plan.dependencies),
    open(get: Getter = unavailable, seed = 0) {
      const run = plan.open(get, {}, seed, unavailable)
      return {
        statistics: run.statistics,
        read: (input: unknown, tick = 0) => run.read('result', tick, input),
      }
    },
  }
}
