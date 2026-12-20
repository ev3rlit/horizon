import { z } from 'zod'
import { measureResult, quantity } from './core.js'
import { type RigPlan } from './core-animation.js'
import { readOperand } from './input.js'
import { inputFile, unwrap, type Environment } from './protocol.js'

export const driverFields = {
  driver: z.number().describe('Position in the declared axis unit (default first stop)').optional(),
  measure: inputFile('Expression yielding the driver quantity (- for stdin)').optional(),
}
export const driverConditions = [{ when: 'driver', then: { exclude: ['measure'] } }]

export async function driverInput(
  env: Environment,
  axis: NonNullable<RigPlan['driver']>,
  args: { driver?: number; measure?: string },
) {
  const doc = args.measure ? await readOperand(env, args.measure, 'measure') : undefined
  const driver = doc
    ? doc.interpret((value) => unwrap(measureResult(value)))
    : quantity(axis.unit, args.driver ?? axis.stops[0])
  return { doc, driver }
}
