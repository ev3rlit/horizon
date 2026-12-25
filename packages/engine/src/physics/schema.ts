import { z } from 'zod'
import { id } from '../identifier.js'
import { spaceSchema, type Space } from '../space.js'
import { pointSchema, type Point } from '../field/scalar.js'
import { measureSchema, type Measure } from '../units/index.js'
import type { Part } from '../composition/dsl.js'
import type { PartSyntax } from '../composition/overrides.js'
import { withParts, type ResultPart } from '../composition/parts.js'

const corners = { id, min: pointSchema, max: pointSchema }
const shape = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('block'), ...corners }),
  z.strictObject({ kind: z.literal('enclosure'), ...corners }),
  z.strictObject({ kind: z.literal('post'), id, center: pointSchema, radius: measureSchema }),
])
const remove = z.strictObject({ kind: z.literal('removeObstacle'), id })
const replace = z.strictObject({ kind: z.literal('replaceObstacle'), obstacle: shape })
type RawPart =
  | z.infer<typeof shape>
  | z.infer<typeof remove>
  | z.infer<typeof replace>
  | { kind: 'obstacles'; parts: RawPart[] }
const group = z.strictObject({
  kind: z.literal('obstacles'),
  get parts(): z.ZodType<RawPart[]> {
    return parts
  },
})
const parts = z.array(z.discriminatedUnion('kind', [shape, remove, replace, group]))
const response = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('stop') }),
  z.strictObject({ kind: z.literal('slide'), limit: z.int().min(1).max(32) }),
])
export const controllerSchema = z.strictObject({
  kind: z.literal('controller'),
  version: z.literal(1),
  id,
  space: spaceSchema,
  radius: measureSchema,
  response,
  parts,
})

type Rectangle<S extends Space> = { id: string; min: Point<S>; max: Point<S> }
export type Obstacle<S extends Space = Space> =
  | (Rectangle<S> & { kind: 'block' })
  | (Rectangle<S> & { kind: 'enclosure' })
  | { kind: 'post'; id: string; center: Point<S>; radius: Measure<S['unit']> }
export type ObstaclePart<S extends Space = Space> =
  | Obstacle<S>
  | { kind: 'obstacles'; parts: ObstaclePart<S>[] }
  | { kind: 'replaceObstacle'; obstacle: Obstacle<S> }
  | { kind: 'removeObstacle'; id: string }
export type Response = z.infer<typeof response>
export type Controller<S extends Space = Space> = {
  kind: 'controller'
  version: 1
  id: string
  space: S
  radius: Measure<S['unit']>
  response: Response
  parts: ObstaclePart<S>[]
}
export const obstacleForms = {
  obstacles: { kind: 'group' },
  block: { kind: 'add' },
  enclosure: { kind: 'add' },
  post: { kind: 'add' },
  removeObstacle: { kind: 'remove' },
  replaceObstacle: { kind: 'replace', field: 'obstacle' },
} satisfies PartSyntax<ObstaclePart, Obstacle>

export const block = <S extends Space>(id: string, min: Point<S>, max: Point<NoInfer<S>>) => ({
  kind: 'block' as const,
  id,
  min,
  max,
})
export const enclosure = <S extends Space>(id: string, min: Point<S>, max: Point<NoInfer<S>>) => ({
  kind: 'enclosure' as const,
  id,
  min,
  max,
})
export const post = <S extends Space>(
  id: string,
  center: Point<S>,
  radius: Measure<NoInfer<S['unit']>>,
) => ({ kind: 'post' as const, id, center, radius })
export const obstacles = <S extends Space>(...parts: Part<ObstaclePart<S>>[]) => ({
  kind: 'obstacles' as const,
  parts: parts.flat(),
})
export const removeObstacle = (id: string) => ({ kind: 'removeObstacle' as const, id })
export const replaceObstacle = <S extends Space>(obstacle: Obstacle<S>) => ({
  kind: 'replaceObstacle' as const,
  obstacle,
})
export const stop = () => ({ kind: 'stop' as const })
export const slide = (limit = 6) => ({ kind: 'slide' as const, limit })
export const controller = <S extends Space>(
  id: string,
  space: S,
  radius: Measure<NoInfer<S['unit']>>,
  response: Response,
  ...parts: Part<ObstaclePart<NoInfer<S>>>[]
): Controller<S> => ({
  kind: 'controller',
  version: 1,
  id,
  space,
  radius,
  response,
  parts: parts.flat(),
})
export const controllerResult = <S extends Space>(
  id: string,
  space: S,
  radius: Measure<NoInfer<S['unit']>>,
  response: Response,
  ...parts: ResultPart<ObstaclePart<NoInfer<S>>>[]
) => withParts(parts, (items) => controller(id, space, radius, response, items))
