import * as z from 'zod'

/** Positive extents for grid cells, radii and other spatial inputs. */
export const meterSchema = z.number().positive().brand<'Meters'>()
export type Meters = z.infer<typeof meterSchema>
export const meters = (value: number) => meterSchema.parse(value)
