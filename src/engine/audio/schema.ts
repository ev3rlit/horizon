import { z } from 'zod'
import { outputSchema, type Output } from '../composition/events.js'
import { timeUnit, type Seconds } from '../composition/schema.js'
import { id } from '../identifier.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Part } from '../composition/dsl.js'
import { checkTree } from '../declarations.js'

const source = z.strictObject({ kind: z.literal('stem'), id })
const fade = z.strictObject({ kind: z.literal('crossfade'), target: id, duration: timeUnit })
const route = z.strictObject({
  kind: z.literal('onOutput'),
  id,
  entity: id.optional(),
  fade,
})
const replace = z.strictObject({ kind: z.literal('replaceRoute'), route })
const dropRoute = z.strictObject({ kind: z.literal('removeRoute'), id })
const dropStem = z.strictObject({ kind: z.literal('removeStem'), id })

export type Stem = z.infer<typeof source>
export type Crossfade = z.infer<typeof fade>
export type Route = z.infer<typeof route>
export type MusicPart =
  Music | Stem | Route | z.infer<typeof replace> | z.infer<typeof dropRoute> | z.infer<typeof dropStem>
export type Music = { kind: 'music'; version: 1; id: string; parts: MusicPart[] }
export const musicSchema = z.strictObject({
  kind: z.literal('music'),
  version: z.literal(1),
  id,
  get parts(): z.ZodType<MusicPart[]> {
    return parts
  },
})
const parts = z
  .array(z.discriminatedUnion('kind', [source, route, replace, dropRoute, dropStem, musicSchema]))
  .max(4096)

export const stem = (id: string): Stem => ({ kind: 'stem', id })
export const crossfade = (target: string, duration: Seconds): Crossfade => ({
  kind: 'crossfade',
  target,
  duration,
})
export const onOutput = (id: string, fade: Crossfade, entity?: string): Route => ({
  kind: 'onOutput',
  id,
  fade,
  ...(entity === undefined ? {} : { entity }),
})
export const replaceRoute = (route: Route): z.infer<typeof replace> => ({ kind: 'replaceRoute', route })
export const removeRoute = (id: string): z.infer<typeof dropRoute> => ({ kind: 'removeRoute', id })
export const removeStem = (id: string): z.infer<typeof dropStem> => ({ kind: 'removeStem', id })

/** Every stem plays on the same transport. The first surviving stem opens
 * at unity gain. A route changes the mix without restarting the transport. */
export const music = (id: string, ...parts: Part<MusicPart>[]): Music => ({
  kind: 'music',
  version: 1,
  id,
  parts: parts.flat(),
})
export const musicResult = (id: string, ...parts: ResultPart<MusicPart>[]) =>
  withParts<MusicPart, Music>(parts, (items) => musicSchema.parse(music(id, items)))

export const maxOutputs = 4096
export const soundtrackSchema = z.strictObject({
  kind: z.literal('soundtrack'),
  version: z.literal(1),
  music: musicSchema,
  outputs: z.array(outputSchema.extend({ time: timeUnit })).max(maxOutputs),
})
export type Soundtrack = Readonly<{
  kind: 'soundtrack'
  version: 1
  music: Music
  outputs: readonly Output[]
}>

export function soundtrack(base: Music | Soundtrack, ...parts: Part<Output>[]): Soundtrack {
  return base.kind === 'soundtrack'
    ? { ...base, outputs: [...base.outputs, ...parts.flat()] }
    : { kind: 'soundtrack', version: 1, music: base, outputs: parts.flat() }
}
export const soundtrackResult = (base: Music | Soundtrack, ...parts: ResultPart<Output>[]) =>
  withParts<Output, Soundtrack>(parts, (items) => {
    checkTree(base)
    const doc = soundtrack(base, items)
    checkTree(doc)
    return soundtrackSchema.parse(doc)
  })
