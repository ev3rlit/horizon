import * as z from 'zod'

export const commandInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('integer'), min: z.int(), max: z.int() }),
  z.strictObject({ kind: z.literal('number'), min: z.number(), max: z.number() }),
])
export type CommandInput = z.infer<typeof commandInputSchema>
/** An inclusive integer range for an event field. */
export const integerInput = (min: number, max: number): CommandInput => ({ kind: 'integer', min, max })
/** An inclusive numeric range for an event field. */
export const numberInput = (min: number, max: number): CommandInput => ({ kind: 'number', min, max })
/** Omission selects the command's checked default. Fixed commands accept no override. */
export function acceptsArgument(input: CommandInput | undefined, value: number | undefined) {
  if (value === undefined) return true
  return (
    !!input &&
    Number.isFinite(value) &&
    (input.kind !== 'integer' || Number.isSafeInteger(value)) &&
    value >= input.min &&
    value <= input.max
  )
}
