import * as z from 'zod'
import { id } from './identifier.js'
import { unitSchema } from './units/catalog.js'

/** Frame names and length units are shared by spatial declarations.
 * Neither implies the orientation or origin of another named frame. */
export const lengthUnit = unitSchema.extract(['m', 'cm', 'km'])
export type Length = z.infer<typeof lengthUnit>
export const spaceSchema = z.strictObject({ id, unit: lengthUnit })
export type Space<Id extends string = string, U extends Length = Length> = Readonly<{ id: Id; unit: U }>
export const space = <const Id extends string, U extends Length>(id: Id, unit: U): Space<Id, U> => ({
  id,
  unit,
})
