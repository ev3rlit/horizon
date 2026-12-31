import { z } from 'zod'
import { checkTree, defineCall, digest, library, observation } from '../engine'
import { freeze } from '../ir/data'
import { fail } from '../ir/fault'
import { idSchema as id } from '../ir/schema'

const inputs = z
  .union([id, z.array(id).min(1).max(128)])
  .transform((v) => (typeof v === 'string' ? [v] : v))
const call = z.strictObject({
  id,
  from: inputs,
  use: z.string().regex(/^[\w.-]+@[1-9]\d*$/),
  options: z.record(z.string(), z.json()),
})
const demand = observation.requirementSchema.extend({
  id,
  late: z.enum(['safeView', 'markedProxy', 'failFrame', 'required']).default('required'),
})
export const schema = z.strictObject({
  version: z.literal(1),
  subject: id,
  offers: z.array(call).min(1).max(1024),
  demands: z.array(demand).min(1).max(1024),
})
export type Declaration = z.input<typeof schema>
export type Demand = Readonly<z.output<typeof demand>>
/** Separate consumer identity and late policy from the semantic comparison. */
export function requirement({ id: _id, late: _late, ...contract }: Demand): observation.Requirement {
  return contract
}
export type Supply = observation.Supply
type Context = Readonly<{
  at: number
  revision: number
  scope: string
  generation: number
  supply: Supply
}>
export type Provider = Readonly<{
  call: { declaration: z.ZodType }
  describe(options: unknown, inputs: readonly Supply[]): Supply
  evaluate(options: unknown, inputs: readonly unknown[], context: Context): unknown
}>

/** Host registrations are trusted pure functions. Only the versioned call and options are persisted. */
export function provider<S extends z.ZodType>(
  options: S,
  describe: (options: z.output<S>, inputs: readonly Supply[]) => Supply,
  evaluate: (options: z.output<S>, inputs: readonly unknown[], context: Context) => unknown,
): Provider {
  return Object.freeze({
    call: defineCall(options, (v) => ({ options: v })),
    describe: (v: unknown, s: readonly Supply[]) => describe(v as z.output<S>, s),
    evaluate: (v: unknown, i: readonly unknown[], c: Context) => evaluate(v as z.output<S>, i, c),
  })
}

export type Offer = Readonly<{
  id: string
  use: string
  from: readonly string[]
  fields: readonly string[]
  path: readonly (number | string)[]
  supply: Supply
}>
export type Program = Readonly<{
  source: z.output<typeof schema>
  sources: Readonly<Record<string, Supply>>
  hash: string
  offers: readonly Offer[]
  /** A batch shares pure intermediate computations only within this one pinned observation. */
  evaluate(
    read: observation.Observation,
    ids: readonly string[],
    resolveField?: (field: string) => unknown,
  ): readonly unknown[]
  affected(fields: readonly string[]): readonly string[]
}>

function unique(ids: readonly string[], path: string) {
  const seen = new Set<string>()
  for (const [i, name] of ids.entries()) {
    if (seen.has(name)) fail('representation', [path, i, 'id'], 'Duplicate declaration.', { name })
    seen.add(name)
  }
}

/** Compile data or its JSON form through the existing versioned composition library.
 * External names refer to fields in a pinned observation. No implicit reads or globals.
 */
export function compile(
  input: unknown,
  sources: Readonly<Record<string, Supply>>,
  providers: Readonly<Record<string, Provider>>,
): Program {
  const data = typeof input === 'string' ? JSON.parse(input) : input
  checkTree(data)
  checkTree(sources)
  const source = freeze(schema.parse(data))
  unique(
    source.offers.map((o) => o.id),
    'offers',
  )
  unique(
    source.demands.map((o) => o.id),
    'demands',
  )
  const external = new Map(
    Object.entries(sources).map(([k, v]) => [id.parse(k), freeze(observation.supplySchema.parse(v))]),
  )
  const byId = new Map(source.offers.map((v, i) => [v.id, i]))
  const registry = new Map(Object.entries(providers))
  for (const [i, entry] of source.offers.entries()) {
    if (external.has(entry.id)) fail('representation', ['offers', i, 'id'], 'An offer shadows a source.')
    if (!registry.has(entry.use))
      fail('representation', ['offers', i, 'use'], 'Missing versioned provider.', { use: entry.use })
  }
  const calls = library(Object.fromEntries([...registry].map(([k, v]) => [k, v.call])))
  const options = freeze(
    calls.expand({ version: 1, compose: source.offers.map(({ use, options }) => ({ use, options })) }),
  ) as readonly { options: unknown }[]
  const done = new Map<string, Offer>(),
    stack = new Set<string>()
  function visit(i: number): Offer {
    const { id, from, use } = source.offers[i]
    const existing = done.get(id)
    if (existing) return existing
    const path = ['offers', i]
    if (stack.has(id)) fail('representation', [...path, 'from'], 'Circular derivation.', { id })
    stack.add(id)
    const fields = new Set<string>()
    const contracts = from.map((key, j) => {
      const direct = external.get(key)
      if (direct) {
        fields.add(key)
        return direct
      }
      const target = byId.get(key)
      if (target === undefined)
        fail('representation', [...path, 'from', j], 'Undeclared source.', { key })
      const node = visit(target)
      for (const f of node.fields) fields.add(f)
      return node.supply
    })
    const description = registry.get(use)!.describe(options[i].options, contracts)
    checkTree(description)
    const supply = observation.supplySchema.parse(description)
    const lost = new Set(contracts.flatMap((s) => s.lost ?? []))
    for (const channel of lost) {
      if (contracts.some((s) => s.provides.includes(channel))) lost.delete(channel)
      else if (supply.provides.includes(channel))
        fail('representation', path, 'A lost channel requires another original source.', { channel })
    }
    const node = freeze({
      id,
      from,
      use,
      path,
      fields: [...fields].sort(),
      supply: { ...supply, lost: [...new Set([...lost, ...(supply.lost ?? [])])].sort() },
    })
    stack.delete(id)
    done.set(id, node)
    return node
  }
  const offers = freeze(source.offers.map((_, i) => visit(i)))
  const hash = digest({ source, offers, sources })
  return Object.freeze({
    source,
    sources: freeze(Object.fromEntries(external)),
    hash,
    offers,
    affected(keys: readonly string[]) {
      const changed = new Set(keys)
      return offers.filter((o) => o.fields.some((f) => changed.has(f))).map((o) => o.id)
    },
    evaluate(
      read: observation.Observation,
      ids: readonly string[],
      resolveField?: (field: string) => unknown,
    ) {
      const check = () => {
        if (!observation.valid(read)) fail('authority', [], 'Read expired.', {}, 'runtime')
      }
      check()
      const context = freeze({
        at: read.at,
        scope: read.scope,
        generation: read.generation,
        revision: read.revision,
      })
      const memo = new Map<string, unknown>()
      function resolve(id: string): unknown {
        check()
        if (memo.has(id)) return memo.get(id)
        if (external.has(id)) {
          if (!read.permittedFields.includes(id))
            fail('authority', [], 'Read outside permitted fields.', {}, 'runtime')
          const value = resolveField ? resolveField(id) : read.values[id]
          memo.set(id, value)
          return value
        }
        const node = done.get(id)
        if (!node) fail('representation', ['offers'], 'Missing offer.', { id }, 'runtime')
        const inputs = node.from.map(resolve)
        check()
        const out = registry
          .get(node.use)!
          .evaluate(options[byId.get(id)!].options, inputs, { ...context, supply: node.supply })
        check()
        if (out === undefined || out instanceof Promise)
          fail('representation', node.path, 'Expected a synchronous value.', {}, 'runtime')
        memo.set(id, out)
        return out
      }
      return ids.map((id) => {
        if (!done.has(id)) fail('representation', ['offers'], 'Unknown offer.', { id }, 'runtime')
        return resolve(id)
      })
    },
  })
}

/** Direct read. A caller can compose custom pure conversions without adding a core kind. */
export const direct = provider(
  z.strictObject({}),
  (_, inputs) => {
    if (inputs.length !== 1) fail('representation', ['from'], 'A direct offer takes one input.')
    return inputs[0]
  },
  (_, inputs) => inputs[0],
)

/** Propagate additive error in the same metric, never dropping an estimate's weaker proof. */
export function transformBound(s: Supply, metric: string, scale: number, added: number) {
  if (![scale, added].every((n) => Number.isFinite(n) && n >= 0))
    throw new RangeError('Invalid error transform')
  const original = s.bounds?.[metric]
  if (!original) return undefined
  const value = original.value * scale + added
  if (Number.isFinite(value)) return { proof: original.proof, value }
}
