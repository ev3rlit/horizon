import { z } from 'zod'
import { compose, type Part } from '../composition/dsl.js'
import { checkTree } from '../declarations.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { id } from '../identifier.js'
import { signalSchema, type Signal } from '../signals/schema.js'
import { unitSchema, type Unit } from '../units/catalog.js'

// A program is supplied by the rendering host. Its inputs belong to the portable scene.
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,62}$/)
const uniformSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('constant'), name, values: z.array(z.number()).min(1).max(4) }),
  z.strictObject({ kind: z.literal('time'), name, unit: z.literal('s') }),
  z.strictObject({ kind: z.literal('texture'), name, texture: id }),
  z.strictObject({
    kind: z.literal('signals'),
    name,
    unit: unitSchema,
    signals: z.array(signalSchema).min(1).max(4),
  }),
])
export const shaderSchema = z.strictObject({
  kind: z.literal('shader'),
  id,
  program: id,
  uniforms: z.array(uniformSchema).max(64),
})
export type Uniform = z.infer<typeof uniformSchema>
export type Shader = z.infer<typeof shaderSchema>
type Vector<T> = [T] | [T, T] | [T, T, T] | [T, T, T, T]
export const uniform = (name: string, ...values: Vector<number>) => ({
  kind: 'constant' as const,
  name,
  values,
})
export const timeUniform = (name: string) => ({ kind: 'time', name, unit: 's' }) as const
export const textureUniform = (name: string, texture: string) =>
  ({ kind: 'texture', name, texture }) as const
export const signalUniform = <U extends Unit>(
  name: string,
  unit: U,
  ...signals: Vector<Signal<NoInfer<U>>>
) => ({ kind: 'signals' as const, name, unit, signals })
export function shader(id: string, program: string, ...parts: Part<Uniform>[]): Shader {
  const value = { kind: 'shader', id, program, uniforms: compose(...parts) }
  checkTree(value)
  return shaderSchema.parse(value)
}

export const shaderResult = (id: string, program: string, ...parts: ResultPart<Uniform>[]) =>
  withParts<Uniform, Shader>(parts, (items) => shader(id, program, items))
