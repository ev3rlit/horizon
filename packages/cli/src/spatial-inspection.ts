import { z } from 'zod'
import type { Result } from './core.js'
import type { Point } from './core-field.js'
import { passThrough } from './contracts.js'
import { source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import type { Environment } from './protocol.js'
import { pointInput, readPoint } from './spatial-query.js'

const args = z.strictObject({
  ...source,
  passThrough,
  point: pointInput,
  inspector: inspectorInput,
})
export const spatialInspection = {
  args,
  conditions: [{ when: 'point', then: { exclude: ['inspector'] } }],
} as const

export function spatialReport<S extends z.ZodRawShape>(summary: S, value: z.ZodType) {
  return z.union([
    z.strictObject(summary),
    z.strictObject({ ...summary, value }),
    z.strictObject({ ...summary, inspection: evaluatedInspection }),
  ])
}

export async function spatialDetails<T>(
  env: Environment,
  options: z.output<typeof args>,
  summary: unknown,
  read: (at: Point) => Result<T>,
) {
  if (options.inspector) return { inspection: await inspectSummary(env, options.inspector, summary) }
  if (options.point) return { value: (await readPoint(env, options.point, read)).value }
  return {}
}
