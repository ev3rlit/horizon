import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { gameSchema, id, referenceSchema, type Ref, type Seconds } from '../composition/schema.js'
import { bindingSchema, type Binding } from '../composition/frame.js'
import { game, type GamePart, type Part } from '../composition/dsl.js'
const measure = z.number().min(-1e12).max(1e12)
const coordinate = z.union([measure, referenceSchema])
const position = z.tuple([coordinate, coordinate, coordinate])
type Position = readonly [number | Ref, number | Ref, number | Ref]
const layer = id
export const commandInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('integer'), min: z.int(), max: z.int() }),
  z.strictObject({ kind: z.literal('number'), min: z.number(), max: z.number() }),
])
export type CommandInput = z.infer<typeof commandInputSchema>
export const integerInput = (min: number, max: number): CommandInput => ({ kind: 'integer', min, max })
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
export const sphereSchema = z.strictObject({
  kind: z.literal('sphere'),
  entity: id,
  layer,
  center: position,
  radius: measure.positive(),
})
export const sweepSchema = z.strictObject({
  kind: z.literal('sweep'),
  id,
  event: id,
  layer,
  from: position,
  to: position,
  radius: measure.nonnegative(),
  value: z.number(),
  input: commandInputSchema.optional(),
})
const commandSchema = z.strictObject({
  kind: z.literal('command'),
  id,
  event: id,
  entity: id.optional(),
  value: z.number(),
  input: commandInputSchema.optional(),
})
const duration = z.number().min(0.001).max(10).brand<'Seconds'>()
const toneSchema = z.strictObject({
  kind: z.literal('tone'),
  output: id,
  frequency: z.number().min(20).max(16000),
  duration,
  gain: z.number().min(0).max(1),
})
const flashSchema = z.strictObject({
  kind: z.literal('flash'),
  output: id,
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  duration,
})
export const domainSchema = z.strictObject({
  kind: z.literal('domain'),
  version: z.literal(1),
  game: gameSchema,
  bindings: z.array(bindingSchema).max(6),
  bodies: z.array(sphereSchema).max(8192),
  commands: z.array(z.discriminatedUnion('kind', [commandSchema, sweepSchema])).max(1024),
  routes: z.array(z.discriminatedUnion('kind', [toneSchema, flashSchema])).max(1024),
})
export type Domain = z.infer<typeof domainSchema>
export type Body = Domain['bodies'][number]
export type Command = Domain['commands'][number]
export type Sweep = z.infer<typeof sweepSchema>
export type Route = Domain['routes'][number]
export type DomainPart = Domain | GamePart | Binding | Body | Command | Route
export const sphere = (entity: string, center: Position, radius: number, layer = 'default'): Body => ({
  kind: 'sphere',
  entity,
  center: [...center],
  radius,
  layer,
})
export const sweep = (
  id: string,
  event: string,
  {
    from,
    to,
    radius = 0,
    layer = 'default',
    value = 1,
    input,
  }: {
    from: Position
    to: Position
    radius?: number
    layer?: string
    value?: number
    input?: CommandInput
  },
): Sweep => ({
  kind: 'sweep',
  id,
  event,
  from: [...from],
  to: [...to],
  radius,
  layer,
  value,
  ...(input !== undefined && { input }),
})
export const command = (
  id: string,
  event: string,
  entity?: string,
  value = 1,
  input?: CommandInput,
): Command => ({
  kind: 'command',
  id,
  event,
  ...(entity !== undefined && { entity }),
  value,
  ...(input !== undefined && { input }),
})
export const tone = (
  output: string,
  options: { frequency: number; duration: Seconds; gain: number },
): Route => ({ ...options, kind: 'tone', output })
export const flash = (output: string, options: { color: string; duration: Seconds }): Route => ({
  ...options,
  kind: 'flash',
  output,
})

/** Compose the same serializable fragments at any nesting depth. Linking
 * happens after assembly so a body may refer to a sibling's coordinates. */
export function domain(...parts: Part<DomainPart>[]): Domain {
  const games: GamePart[] = [],
    bindings: Binding[] = [],
    bodies: Body[] = [],
    commands: Command[] = [],
    routes: Route[] = []
  for (const p of parts.flat()) {
    if (!('kind' in p)) games.push(p)
    else
      switch (p.kind) {
        case 'domain': {
          checkTree(p)
          const data = domainSchema.parse(p)
          games.push(data.game)
          bindings.push(...data.bindings)
          bodies.push(...data.bodies)
          commands.push(...data.commands)
          routes.push(...data.routes)
          break
        }
        case 'bind':
          bindings.push(p)
          break
        case 'sphere':
          bodies.push(p)
          break
        case 'sweep':
        case 'command':
          commands.push(p)
          break
        case 'flash':
        case 'tone':
          routes.push(p)
          break
        default:
          games.push(p)
      }
  }
  const data = { kind: 'domain', version: 1, game: game(games), bindings, bodies, commands, routes }
  checkTree(data)
  return domainSchema.parse(data)
}
