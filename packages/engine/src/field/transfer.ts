import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id, qualifiedId } from '../identifier.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { Scope } from '../execution/types.js'

const count = z.int().nonnegative()
const name = z.string().trim().min(1)
const key = z.strictObject({ origin: name, sequence: z.int().positive() })
const slot = qualifiedId(0)
export const exchangeSchema = z.strictObject({
  id,
  owner: slot,
  clock: slot,
  rule: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]*@[1-9][0-9]*$/),
  from: slot,
  to: slot,
  input: slot,
  quantity: name,
  unit: name,
  preserve: z.array(name).min(1).readonly(),
  boundary: z.literal('closed'),
  timing: z.literal('window'),
  bindings: z.record(slot, slot).readonly().optional(),
})
export type Exchange = Readonly<z.output<typeof exchangeSchema>>
export type ExchangeSpec = Omit<Exchange, 'id'>
/** Declare the two sides of a change. Nothing is read or moved here. */
export function exchange(id: string, spec: ExchangeSpec): Exchange {
  return { ...spec, id }
}
function reject(
  code: string,
  path: (string | number)[] = [],
  phase: 'runtime' | 'compile' = 'runtime',
): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection', phase, path }))
}

export function validateExchanges(exchanges: readonly Exchange[]): Result<void> {
  return attempt(
    () => {
      checkTree(exchanges)
      const ids = new Set<string>(),
        owners = new Map<string, string>()
      for (const [i, e] of exchanges.entries()) {
        const at = ['exchanges', i]
        const parsed = exchangeSchema.safeParse(e)
        if (!parsed.success || !sameData(parsed.data, e)) reject('schema', at, 'compile')
        if (e.from === e.to || ids.has(e.id)) reject('conflict', at, 'compile')
        ids.add(e.id)
        for (const end of ['from', 'to'] as const) {
          const target = e[end],
            owner = owners.get(target)
          if (owner !== undefined && owner !== e.owner) reject('writer', [...at, end], 'compile')
          owners.set(target, e.owner)
        }
      }
    },
    'compile',
    'field.schema',
  )
}

const scopeSchema = z.strictObject({ id, generation: count })
const body = key.extend({
  exchange: id,
  baseRevision: count,
  clock: slot,
  fromUs: count,
  toUs: count,
  amount: z.number().nonnegative(),
  component: name,
  unit: name,
  history: z.array(name).readonly(),
  action: z.enum(['apply', 'send', 'accept', 'cancel']).optional(),
  flight: key.optional(),
})
export const transferInputSchema = body.extend({ scope: scopeSchema })
export type TransferInput = Readonly<z.output<typeof transferInputSchema>>
const balanceSchema = z.strictObject({
  id: slot,
  component: name,
  unit: name,
  amount: z.number().nonnegative(),
})
export type Balance = Readonly<z.output<typeof balanceSchema>>
const record = key.extend({
  input: body,
  amount: z.number().nonnegative(),
  unit: name,
  revision: z.int().positive(),
  from: slot,
  to: slot,
  rule: name,
})
type Recorded = z.output<typeof record>
export type TransferReceipt = Readonly<Recorded & { duplicate: boolean }>
function token(k: z.output<typeof key>) {
  return JSON.stringify([k.origin, k.sequence])
}
function bin(b: Pick<Balance, 'id' | 'component'>) {
  return JSON.stringify([b.id, b.component])
}
// Zod's readonly array freezes its container before freeze() can reach the nested objects.
function immutableList<T extends z.ZodType>(item: T) {
  return z.array(item.transform((value) => freeze(value))).readonly()
}
const state = z.strictObject({
  owner: slot,
  scopeId: id.optional(),
  revision: count,
  balances: immutableList(balanceSchema),
  receipts: immutableList(record),
  inTransit: immutableList(record),
  confirmed: immutableList(key),
  pending: immutableList(z.strictObject({ at: count, input: body })),
})
export const transferStateSchema = state.refine((s) => {
  const bins = new Map(s.balances.map((b) => [bin(b), b]))
  const cursors = new Map(s.confirmed.map((c) => [c.origin, c.sequence]))
  if (bins.size !== s.balances.length || cursors.size !== s.confirmed.length) return false
  const sent = new Map<string, Recorded>()
  for (const r of s.receipts) {
    if (
      r.revision > s.revision ||
      token(r) !== token(r.input) ||
      (cursors.get(r.origin) ?? 0) + 1 !== r.sequence
    )
      return false
    cursors.set(r.origin, r.sequence)
    for (const id of [r.from, r.to]) {
      if (bins.get(bin({ id, component: r.input.component }))?.unit !== r.unit) return false
    }
    if (r.input.action === 'send') sent.set(token(r), r)
    if (r.input.flight) sent.delete(token(r.input.flight))
  }
  return (
    sent.size === s.inTransit.length &&
    s.inTransit.every((f) => {
      const k = token(f)
      return sameData(sent.get(k), f) && sent.delete(k)
    })
  )
})
export type TransferState = Readonly<z.output<typeof state>>
/** Immutable stock per named location and component. */
export function inventory(owner: string, balances: readonly Balance[]): TransferState {
  checkTree(balances)
  return freeze(
    transferStateSchema.parse({
      owner,
      revision: 0,
      balances,
      receipts: [],
      confirmed: [],
      inTransit: [],
      pending: [],
    }),
  )
}
/** A pure domain law returns an amount in the declared destination unit. */
export type TransferRule = (input: TransferInput, available: number, exchange: Exchange) => number
export type TransferAuthority = Readonly<{
  scope: Scope
  owner: string
  rules: Readonly<Record<string, TransferRule>>
}>
export type TransferChange = Readonly<{ state: TransferState; receipts: readonly TransferReceipt[] }>

function totals(s: TransferState) {
  const sums = new Map<string, number>()
  function add(component: string, unit: string, n: number) {
    const k = JSON.stringify([component, unit])
    const amount = (sums.get(k) ?? 0) + n
    if (!Number.isFinite(amount)) reject('balance')
    sums.set(k, amount)
  }
  for (const b of s.balances) add(b.component, b.unit, b.amount)
  for (const f of s.inTransit) add(f.input.component, f.unit, f.amount)
  return sums
}

function checked(s: TransferState) {
  checkTree(s)
  const parsed = transferStateSchema.safeParse(s)
  if (!parsed.success || !sameData(s, parsed.data)) reject('schema', ['state'])
  return parsed.data
}
function compare(a: TransferInput, b: TransferInput) {
  return (
    a.toUs - b.toUs ||
    (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0) ||
    a.sequence - b.sequence
  )
}

/** Validate a whole time window against the same opening balances, then publish both sides together. */
export function transfer(
  previous: TransferState,
  inputs: readonly TransferInput[],
  exchanges: readonly Exchange[],
  binding: TransferAuthority,
): Result<TransferChange> {
  return attempt(
    () => {
      const before = checked(previous)
      const valid = validateExchanges(exchanges)
      if (!valid.ok) throw new EngineFault(valid.error)
      if (
        before.owner !== binding.owner ||
        (before.scopeId !== undefined && before.scopeId !== binding.scope.id)
      )
        reject('authority')
      const laws = new Map(exchanges.map((e) => [e.id, freeze(structuredClone(e))]))
      checkTree(inputs)
      const ordered = inputs
        .map((i, n) => {
          const request = transferInputSchema.safeParse(i)
          if (!request.success || !sameData(i, request.data)) reject('schema', ['inputs', n])
          if (!sameData(i.scope, binding.scope)) reject('authority', ['inputs', n, 'scope'])
          if (i.fromUs >= i.toUs) reject('stale', ['inputs', n, 'toUs'])
          return freeze(request.data)
        })
        .sort(compare)
      if (ordered.some((input) => input.clock !== ordered[0].clock))
        throw new EngineFault(issue('execution.clock', { kind: 'rejection', path: ['inputs'] }))
      const locations = new Map(before.balances.map((b, i) => [bin(b), i]))
      const balances = before.balances.map((b) => ({ ...b }))
      const reserved = balances.map(() => 0)
      const records = [...before.receipts]
      const seen = new Map(records.map((r) => [token(r), r]))
      const watermark = new Map(before.confirmed.map((k) => [k.origin, k.sequence]))
      const cursor = new Map(watermark)
      for (const r of records) cursor.set(r.origin, r.sequence)
      const transit = new Map(before.inTransit.map((f) => [token(f), f]))
      const receipts: TransferReceipt[] = []
      const revision = before.revision + 1
      for (const [i, input] of ordered.entries()) {
        const path = ['inputs', i],
          { scope: _, ...payload } = input
        const { origin, sequence, component, action = 'apply' } = input
        const tokenId = token(input)
        const e = laws.get(input.exchange)
        if (!e || e.owner !== binding.owner) reject('authority', path)
        if (e.clock !== input.clock) reject('clock', path)
        if (!Object.hasOwn(binding.rules, e.rule)) reject('rule', path)
        if (sequence <= (watermark.get(origin) ?? 0)) reject('expiredReceipt', path)
        const old = seen.get(tokenId)
        if (old) {
          if (
            !sameData(old.input, payload) ||
            old.rule !== e.rule ||
            old.from !== e.from ||
            old.to !== e.to ||
            old.unit !== e.unit
          )
            reject('conflict', path)
          receipts.push({ ...old, duplicate: true })
          continue
        }
        if (sequence !== (cursor.get(origin) ?? 0) + 1) reject('conflict', path)
        if (input.baseRevision !== before.revision) reject('stale', path)
        const from = locations.get(bin({ id: e.from, component }))
        const to = locations.get(bin({ id: e.to, component }))
        if (from === undefined || to === undefined) reject('missing', path)
        if (balances[from].unit !== e.unit || balances[to].unit !== e.unit) reject('unit', path)
        let amount: number
        if (action === 'accept' || action === 'cancel') {
          if (!input.flight) reject('conflict', path)
          const k = token(input.flight)
          const flight = transit.get(k)
          if (
            !flight ||
            flight.revision >= revision ||
            flight.input.component !== component ||
            flight.input.exchange !== input.exchange ||
            flight.from !== e.from ||
            flight.to !== e.to ||
            flight.rule !== e.rule ||
            flight.amount !== input.amount ||
            input.unit !== e.unit ||
            input.toUs < flight.input.toUs
          )
            reject('conflict', path)
          amount = flight.amount
          transit.delete(k)
          balances[action === 'accept' ? to : from].amount += amount
        } else {
          if (input.flight) reject('conflict', path)
          const available = before.balances[from].amount
          amount = binding.rules[e.rule](input, available, e)
          if (!Number.isFinite(amount) || amount < 0 || (reserved[from] += amount) > available)
            reject('balance', path)
          balances[from].amount -= amount
          if (action === 'apply') balances[to].amount += amount
        }
        const entry: Recorded = {
          origin,
          sequence,
          from: e.from,
          to: e.to,
          rule: e.rule,
          unit: e.unit,
          amount,
          revision,
          input: payload,
        }
        if (action === 'send') transit.set(tokenId, entry)
        seen.set(tokenId, entry)
        cursor.set(origin, sequence)
        records.push(entry)
        receipts.push({ ...entry, duplicate: false })
      }
      const next: TransferState = {
        ...before,
        balances,
        receipts: records,
        inTransit: [...transit.values()],
        ...(records.length === before.receipts.length ? {} : { revision, scopeId: binding.scope.id }),
      }
      const start = totals(before)
      for (const [key, end] of totals(next)) {
        const initial = start.get(key) ?? 0
        if (Math.abs(initial - end) > 1e-9 * Math.max(1, initial)) reject('balance')
      }
      if (!transferStateSchema.safeParse(next).success) reject('balance')
      return freeze({ state: next, receipts })
    },
    'runtime',
    'field.rule',
  )
}

/** Acknowledge a durable consecutive prefix. Never forget a shipment still in flight. */
export function confirmTransfers(
  source: TransferState,
  through: Readonly<{ origin: string; sequence: number }>,
  durableRevision: number,
): Result<TransferState> {
  return attempt(() => {
    const s = checked(source)
    key.parse(through)
    count.parse(durableRevision)
    const match = (r: z.output<typeof key>) =>
      r.origin === through.origin && r.sequence <= through.sequence
    if (
      durableRevision > s.revision ||
      !s.receipts.some((r) => token(r) === token(through)) ||
      s.inTransit.some(match) ||
      s.receipts.some((r) => match(r) && r.revision > durableRevision)
    )
      reject('conflict')
    return freeze(
      transferStateSchema.parse({
        ...s,
        receipts: s.receipts.filter((r) => !match(r)),
        confirmed: [...s.confirmed.filter((c) => c.origin !== through.origin), through],
      }),
    )
  })
}
export { linkTransfers, type Contribution, type TransferBinding } from './transfer-link.js'
