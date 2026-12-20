import { z } from 'zod'
import {
  cadenceSchema,
  gameSchema,
  id,
  referenceSchema,
  type FrequencyTrigger,
  type Game,
} from '../composition/schema.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Part } from '../composition/dsl.js'
import type { Result } from '../result.js'
import type { LinearUnit } from '../units/catalog.js'
import {
  quantitySchema,
  rangeSchema,
  unitSchema,
  type Convertible,
  type Quantity,
  type Range,
  type Unit,
} from '../units/index.js'

export {
  cadenceSchema,
  portSchema,
  portUseSchema,
  type PortContract,
  type PortUse,
} from '../composition/schema.js'
export type Cadence<Id extends string = string> = Readonly<{
  kind: 'cadence'
  id: Id
  trigger: FrequencyTrigger
}>
export type Clock = string | Cadence
export const cadence = <const Id extends string>(id: Id, trigger: FrequencyTrigger): Cadence<Id> => ({
  kind: 'cadence',
  id,
  trigger,
})

const address = referenceSchema.required()
export type Address = z.infer<typeof address>
const port = { ref: address, range: rangeSchema, space: id }
const sourceSchema = z.strictObject({ ...port, clock: z.union([id, cadenceSchema]) })
export const inletSchema = z.strictObject({ kind: z.literal('inlet'), ...port, clock: cadenceSchema })
const stepSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sample'), clock: cadenceSchema }),
  z.strictObject({ kind: z.literal('convert'), to: unitSchema }),
  z.strictObject({ kind: z.literal('remap'), from: rangeSchema, to: rangeSchema }),
  z.strictObject({
    kind: z.literal('reframe'),
    from: id,
    to: id,
    offset: quantitySchema,
    direction: z.union([z.literal(1), z.literal(-1)]),
  }),
])
export const signalSchema = z.strictObject({
  kind: z.literal('signal'),
  source: sourceSchema,
  steps: z.array(stepSchema).max(16),
})
const bindingSchema = z.strictObject({
  kind: z.literal('bind'),
  target: inletSchema,
  signal: signalSchema,
})
const bindings = z.array(bindingSchema).min(1).max(4096)
export const wiringSchema = z.strictObject({ kind: z.literal('wiring'), id, bindings })
export type Wiring = z.infer<typeof wiringSchema>
export const signalsSchema = z.strictObject({
  kind: z.literal('signals'),
  version: z.literal(1),
  id,
  game: gameSchema,
  bindings,
})
export type Signals = z.infer<typeof signalsSchema>
export type Binding = z.infer<typeof bindingSchema>
export type Normalized = 'normalized'
export type Acceleration = 'm/s2'
type Data = z.infer<typeof signalSchema>
type Step = z.infer<typeof stepSchema>
declare const output: unique symbol
/** Metadata describes the result in TS. A wire document only stores the
 * source and the transformations, so it cannot lie about its final unit. */
export type Signal<
  U extends Unit = Unit,
  C extends Clock = Clock,
  F extends string = 'scalar',
> = Readonly<Data> & { readonly [output]: [U, C, F] }
export type Inlet<
  U extends Unit = Unit,
  C extends Cadence = Cadence,
  F extends string = 'scalar',
> = Readonly<{ kind: 'inlet'; ref: Address; range: Range<U>; clock: C; space: F }>

function typed<U extends Unit, C extends Clock, F extends string>(data: Data) {
  return data as Signal<U, C, F>
}
function transform<U extends Unit, C extends Clock, F extends string>(input: Data, step: Step) {
  return typed<U, C, F>({ ...input, steps: [...input.steps, step] })
}
export function signal<U extends Unit, const C extends Clock>(
  ref: Address,
  range: Range<U>,
  clock: C,
): Signal<U, C>
export function signal<U extends Unit, const C extends Clock, const F extends string>(
  ref: Address,
  range: Range<U>,
  clock: C,
  space: F,
): Signal<U, C, F>
export function signal(
  ref: Address,
  range: Range,
  clock: Clock,
  space = 'scalar',
): Signal<Unit, Clock, string> {
  return typed({ kind: 'signal', source: { ref, range, clock, space }, steps: [] })
}
export function inlet<U extends Unit, const C extends Cadence>(
  ref: Address,
  range: Range<U>,
  clock: C,
): Inlet<U, C>
export function inlet<U extends Unit, const C extends Cadence, const F extends string>(
  ref: Address,
  range: Range<U>,
  clock: C,
  space: F,
): Inlet<U, C, F>
export function inlet(
  ref: Address,
  range: Range,
  clock: Cadence,
  space = 'scalar',
): Inlet<Unit, Cadence, string> {
  return { kind: 'inlet', ref, range, clock, space }
}

export function atTick<C extends Cadence, U extends Unit, F extends string>(
  clock: C,
  input: Signal<U, Clock, F>,
) {
  return transform<U, C, F>(input, { kind: 'sample', clock })
}
export function convert<
  U extends Unit,
  V extends Convertible<NoInfer<U>>,
  C extends Clock,
  F extends string,
>(input: Signal<U, C, F>, to: V) {
  return transform<V, C, F>(input, { kind: 'convert', to })
}
export function remap<U extends Unit, V extends Unit, C extends Clock, F extends string>(
  input: Signal<U, C, F>,
  from: Range<NoInfer<U>>,
  to: Range<V>,
) {
  return transform<V, C, F>(input, { kind: 'remap', from, to })
}
export function reframe<U extends LinearUnit, C extends Clock, F extends string, const G extends string>(
  input: Signal<U, C, F>,
  from: NoInfer<F>,
  to: G,
  offset: Quantity<NoInfer<U>>,
  direction: 1 | -1 = 1,
) {
  return transform<U, C, G>(input, { kind: 'reframe', from, to, offset, direction })
}

export function bind<U extends Unit, C extends Cadence, F extends string>(
  target: Inlet<U, C, F>,
  input: Signal<NoInfer<U>, NoInfer<C>, NoInfer<F>>,
): Binding {
  return { kind: 'bind', target, signal: input }
}
/** Describe connections independently of the game that will provide the ports. */
export function wire(base: string | Wiring, ...parts: Part<Binding>[]): Wiring {
  const group = typeof base === 'string' ? { kind: 'wiring' as const, id: base, bindings: [] } : base
  return { ...group, bindings: [...group.bindings, ...parts.flat()] }
}
export function wireResult(base: string | Wiring | Result<Wiring>, ...parts: ResultPart<Binding>[]) {
  return withParts<string | Wiring | Binding, Wiring>([base, ...parts], ([group, ...bindings]) =>
    wiringSchema.parse(wire(group as string | Wiring, bindings as Binding[])),
  )
}
type NewWiring = [id: string, game: Game, ...bindings: Part<Binding>[]]
type MoreWiring = [previous: Signals, ...bindings: Part<Binding>[]]
function startsGame(args: NewWiring | MoreWiring): args is NewWiring {
  return typeof args[0] === 'string'
}
export function signals(...args: NewWiring | MoreWiring): Signals {
  if (startsGame(args)) {
    const [id, game, ...bindings] = args
    return { kind: 'signals', version: 1, id, game, bindings: bindings.flat() }
  }
  const [previous, ...bindings] = args
  return { ...previous, bindings: [...previous.bindings, ...bindings.flat()] }
}
export function signalsResult(
  id: string,
  base: Game | Result<Game>,
  ...bindings: ResultPart<Binding>[]
) {
  return withParts<Game | Binding, Signals>([base, ...bindings], ([game, ...parts]) =>
    signalsSchema.parse({ kind: 'signals', version: 1, id, game, bindings: parts }),
  )
}
