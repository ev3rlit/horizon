import { z } from 'zod'
import type { Triple } from '../direction.js'
import { id } from '../identifier.js'
import { timeUnit, type Seconds } from '../composition/schema.js'
import { trackSchema, type Track } from '../animation/track.js'
import { measureSchema, rangeSchema, type Measure, type Range } from '../units/index.js'
import { spaceSchema, type Space } from '../space.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Part } from '../composition/dsl.js'

export const maxParticles = 16384
const motion = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('stationary') }),
  z.strictObject({
    kind: z.literal('spray'),
    count: z.int().min(1).max(maxParticles),
    speed: z.union([rangeSchema, measureSchema]),
    spread: measureSchema,
    acceleration: measureSchema,
  }),
])
const shape = z.enum(['disc', 'streak', 'cloud', 'glow', 'ring', 'mark'])
export const layerStyleSchema = z.strictObject({
  shape,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
})
const paint = layerStyleSchema.extend({
  radius: trackSchema,
  opacity: trackSchema,
})
const layer = z.strictObject({
  kind: z.literal('particles'),
  id,
  motion,
  appearance: paint,
  after: z.array(id).max(1024),
  delays: z.array(timeUnit).max(1024),
})
const replace = z.strictObject({ kind: z.literal('replaceLayer'), layer })
const remove = z.strictObject({ kind: z.literal('removeLayer'), id })
type RawLayer = z.infer<typeof layer>
type RawPart =
  | RawLayer
  | z.infer<typeof replace>
  | z.infer<typeof remove>
  | { kind: 'parallel'; parts: RawPart[] }
  | { kind: 'vfx'; id: string; version: 1; parts: RawPart[] }
const group = z.strictObject({
  kind: z.literal('parallel'),
  get parts(): z.ZodType<RawPart[]> {
    return instructions
  },
})
export const vfxSchema = z.strictObject({
  kind: z.literal('vfx'),
  version: z.literal(1),
  id,
  get parts(): z.ZodType<RawPart[]> {
    return instructions
  },
})
const instructions = z
  .array(z.discriminatedUnion('kind', [layer, replace, remove, group, vfxSchema]))
  .max(4096)

export type Shape = z.infer<typeof shape>
export type Appearance = {
  shape: Shape
  color: string
  radius: Track<'m'>
  opacity: Track<'normalized'>
}
export type Spray = {
  kind: 'spray'
  count: number
  speed: Range<'m/s'> | Measure<'m/s'>
  spread: Measure<'deg'> | Measure<'rad'>
  acceleration: Measure<'m/s2'>
}
export type Motion = Spray | { kind: 'stationary' }
export type Layer = Omit<RawLayer, 'motion' | 'appearance'> & { motion: Motion; appearance: Appearance }
export type Vfx = { kind: 'vfx'; id: string; version: 1; parts: VfxPart[] }
export type Parallel = { kind: 'parallel'; parts: VfxPart[] }
export type VfxPart =
  Vfx | Parallel | Layer | { kind: 'replaceLayer'; layer: Layer } | z.infer<typeof remove>
export const stationary = () => ({ kind: 'stationary' }) as const
export const spray = (
  count: number,
  speed: Spray['speed'],
  spread: Spray['spread'],
  acceleration: Spray['acceleration'],
): Spray => ({
  kind: 'spray',
  count,
  speed,
  spread,
  acceleration,
})
export const appearance = (
  shape: Shape,
  color: string,
  radius: Track<'m'>,
  opacity: Track<'normalized'>,
): Appearance => ({
  shape,
  color,
  radius,
  opacity,
})
export const particles = (id: string, motion: Motion, appearance: Appearance): Layer => ({
  kind: 'particles',
  id,
  motion,
  appearance,
  after: [],
  delays: [],
})
export const after = (id: string, layer: Layer): Layer => ({ ...layer, after: [...layer.after, id] })
export const delay = (span: Seconds, layer: Layer): Layer => ({
  ...layer,
  delays: [...layer.delays, span],
})
export const replaceLayer = (layer: Layer) => ({ kind: 'replaceLayer' as const, layer })
export const removeLayer = (id: string) => ({ kind: 'removeLayer' as const, id })
export const parallel = (...parts: Part<VfxPart>[]): Parallel => ({
  kind: 'parallel',
  parts: parts.flat(),
})
export const vfx = (id: string, ...parts: Part<VfxPart>[]): Vfx => ({
  kind: 'vfx',
  version: 1,
  id,
  parts: parts.flat(),
})
export const vfxResult = (id: string, ...parts: ResultPart<VfxPart>[]) =>
  withParts<VfxPart, Vfx>(parts, (items) => vfxSchema.parse(vfx(id, items)) as Vfx)

const vector = z.tuple([z.number(), z.number(), z.number()])
export const emissionSchema = z.strictObject({
  space: spaceSchema.extend({ unit: z.literal('m') }),
  position: vector,
  normal: vector,
  seed: z.int().min(0).max(0xffffffff),
})
export type Vector = Triple
export type Emission = Readonly<{
  space: Space<string, 'm'>
  position: Vector
  normal: Vector
  seed: number
}>
export const emission = (
  space: Emission['space'],
  position: Vector,
  normal: Vector,
  seed: number,
): Emission => ({ space, position, normal, seed })
export { space } from '../space.js'
