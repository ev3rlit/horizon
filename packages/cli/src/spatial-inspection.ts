import { z } from 'zod'
import type { Result } from './core.js'
import type { Point } from './core-field.js'
import { passThrough } from './contracts.js'
import { readOperand, source } from './input.js'
import { prepareInspection } from './inspection-plan.js'
import { inspectionReport, inspectRows } from './inspection.js'
import { inputFile, type Environment } from './protocol.js'
import { pointInput, readPoint } from './spatial-query.js'

const args = z.strictObject({
  ...source,
  passThrough,
  point: pointInput,
  inspector: inputFile('Inspector declaration for the spatial summary (- for stdin)').optional(),
})
export const spatialInspection = {
  args,
  conditions: [{ when: 'point', then: { exclude: ['inspector'] } }],
} as const

export function spatialReport<S extends z.ZodRawShape>(summary: S, value: z.ZodType) {
  return z.union([
    z.strictObject(summary),
    z.strictObject({ ...summary, value }),
    z.strictObject({ ...summary, inspection: inspectionReport.required({ values: true }) }),
  ])
}

export async function spatialDetails<T>(
  env: Environment,
  options: z.output<typeof args>,
  summary: unknown,
  read: (at: Point) => Result<T>,
) {
  if (options.inspector) {
    const doc = await readOperand(env, options.inspector, 'inspector')
    const plan = prepareInspection(doc)
    return { inspection: inspectRows(doc, plan, { value: summary }) }
  }
  if (options.point) return { value: (await readPoint(env, options.point, read)).value }
  return {}
}
