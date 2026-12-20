import { z } from 'zod'

// The public recursive schema erases the array's element type. Recover the
// actual variants by parsing engine-built examples, independent of union order.
export function memberFor(union: z.ZodType, example: unknown): z.ZodType {
  if (union instanceof z.ZodUnion) {
    for (const member of union.options) {
      if (member instanceof z.ZodType && member.safeParse(example).success) return member
    }
  }
  throw new Error('No matching declaration variant')
}

export function objectSchema<T extends object>(member: z.ZodType<T>) {
  if (!(member instanceof z.ZodObject)) throw new Error('Expected an object declaration')
  return member as z.ZodObject<{ [K in keyof T]-?: z.ZodType<T[K]> }>
}

export function variant<T extends object>(union: z.ZodType, example: T) {
  return objectSchema(memberFor(union, example) as z.ZodType<T>)
}
