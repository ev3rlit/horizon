import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import type {
  DelegationPolicy,
  DelegatedOrder,
  DelegationEvidence,
  DelegatedStep,
} from './delegation-types.js'

export const identifier = z.string().min(1).max(256)
const natural = z.int().nonnegative()
const positive = z.int().positive()
const names = z.array(identifier).refine((xs) => new Set(xs).size === xs.length)
const amounts = z.record(identifier, natural)
const intent = z.strictObject({
  id: identifier,
  revision: natural,
  arguments: z.record(identifier, z.union([z.number(), z.string(), z.boolean()])),
})
export const grantSchema = z
  .strictObject({
    lineage: identifier,
    grant: identifier,
    owner: identifier,
    delegate: identifier,
    actor: identifier,
    generation: natural,
    clock: identifier,
    startUs: natural,
    expiresUs: positive,
    throughUs: positive,
    definition: identifier,
    intent,
    rules: identifier,
    mode: z.enum(['fixed', 'scope']),
    limits: amounts,
    requests: positive,
    replacements: natural,
    prerequisites: names.optional(),
    access: z.record(
      identifier,
      z.strictObject({
        read: z.boolean(),
        edit: names,
        execute: z.boolean().optional(),
        resolve: z.boolean().optional(),
      }),
    ),
  })
  .refine(
    (g) =>
      g.owner !== g.delegate &&
      g.startUs < g.expiresUs &&
      g.startUs < g.throughUs &&
      (g.mode === 'scope' || g.replacements === 0),
  )
const step = z.strictObject({
  action: identifier,
  version: positive,
  target: identifier,
  value: z.number(),
  effects: names,
  limits: amounts,
  requires: names,
})
const plan = z.strictObject({
  id: identifier,
  step: identifier,
  candidates: z.array(step).min(1),
  replacements: z.array(z.strictObject({ from: identifier, to: identifier })),
})
const ticket = z.strictObject({
  execution: identifier,
  scope: z
    .strictObject({
      candidates: plan.shape.candidates,
      replacements: plan.shape.replacements,
      limit: natural,
    })
    .optional(),
  lineage: identifier,
  grant: identifier,
  intent: identifier,
  generation: positive,
  revision: natural,
  plan: identifier,
  planRevision: positive,
  step: identifier,
  selected: step,
  approval: positive,
})
const proof = z.strictObject({
  status: z.enum(['applied', 'rejected']),
  peer: identifier,
  message: z.unknown(),
  receipt: z.unknown(),
  cost: amounts,
  effects: names,
  atUs: natural,
  commit: natural,
})
const order = z.strictObject({
  id: identifier,
  review: ticket,
  generation: positive,
  recordRevision: positive,
  status: z.enum(['accepted', 'applied', 'rejected', 'cancelled', 'pending', 'unknown']),
  reserved: amounts,
  spent: amounts,
  evidence: proof.optional(),
  cap: amounts,
  transfers: z.array(positive),
})
const active = z.strictObject({
  id: identifier,
  revision: positive,
  approved: z.boolean(),
  closed: z.boolean(),
  substituted: z.boolean(),
  definition: plan,
  ticket,
  checks: names,
})
const archive = z.strictObject({
  version: z.literal(1),
  binding: grantSchema,
  generation: positive,
  intent,
  revoked: z.boolean(),
  disputed: names,
  serial: natural,
  requests: natural,
  replacements: natural,
  reserved: amounts,
  spent: amounts,
  plans: z.array(active),
  history: z.array(active),
  previous: z.array(intent),
  orders: z.array(order),
  denied: z.array(z.strictObject({ id: identifier, review: ticket })),
})
export type Grant = z.infer<typeof grantSchema>
export type Archive = z.infer<typeof archive>
export type Plan = z.infer<typeof active>
export type Order = z.infer<typeof order>
type Amounts = Record<string, number>
export function requireValid(value: unknown): asserts value {
  if (!value) throw new Error('interface.invalidDelegation')
}

export function within(cost: Amounts, cap: Amounts) {
  return (
    Object.keys(cost).length === Object.keys(cap).length &&
    Object.entries(cost).every(
      ([key, n]) => Object.hasOwn(cap, key) && Number.isSafeInteger(n) && n >= 0 && n <= cap[key],
    )
  )
}
export function combine(base: Amounts, ...terms: Amounts[]) {
  return Object.fromEntries(Object.keys(base).map((k) => [k, terms.reduce((sum, x) => sum + x[k], 0)]))
}
export function compilePlans(
  policy: Pick<DelegationPolicy, 'generate' | 'validate'>,
  grant: Grant,
  current: Archive['intent'],
) {
  const original = freeze(structuredClone(current))
  requireValid(policy.validate(original) === true)
  const raw = policy.generate(original)
  checkTree(raw)
  const plans = z.array(plan).min(1).parse(raw)
  requireValid(new Set(plans.map((p) => p.id)).size === plans.length)
  for (const p of plans) {
    const actions = new Set(p.candidates.map((s) => s.action))
    requireValid(actions.size === p.candidates.length)
    for (const s of p.candidates) {
      const checks = (grant.prerequisites ?? []).filter((key) => s.requires.includes(key))
      requireValid(
        within(s.limits, grant.limits) && !s.requires.includes(p.step) && sameData(checks, s.requires),
      )
    }
    for (const r of p.replacements) {
      const from = p.candidates.find((s) => s.action === r.from)
      const to = p.candidates.find((s) => s.action === r.to)
      requireValid(
        from &&
          to &&
          from !== to &&
          from.target === to.target &&
          from.requires.every((key) => to.requires.includes(key)),
      )
    }
  }
  return plans
}

export function validProof(e: DelegationEvidence, grant: Grant, selected: DelegatedStep, cap: Amounts) {
  checkTree(e)
  return (
    proof.safeParse(e).success &&
    e.receipt != null &&
    e.message != null &&
    e.atUs >= grant.startUs &&
    e.atUs < grant.expiresUs &&
    e.atUs <= grant.throughUs &&
    within(e.cost, cap) &&
    (e.status === 'applied'
      ? sameData(e.effects, selected.effects)
      : !e.effects.length && Object.values(e.cost).every((n) => n === 0))
  )
}
export function pending(o: DelegatedOrder) {
  return o.status === 'unknown' || o.status === 'pending'
}

/** Reconstruct every sum from addressed requests before the new owner can acquire the slot. */
export function decodeArchive(
  raw: unknown,
  grant: Grant,
  compile: (current: Archive['intent']) => Plan['definition'][],
) {
  checkTree(raw)
  const data = archive.parse(structuredClone(raw))
  const { generation, orders, intent: current, plans, history } = data
  requireValid(
    // Permissions come from the new authenticated owner. No saved read access is granted.
    sameData({ ...data.binding, access: grant.access }, grant) &&
      data.requests === orders.length &&
      data.requests <= grant.requests &&
      data.replacements <= grant.replacements &&
      current.id === grant.intent.id,
  )
  const versions = [...data.previous, current]
  requireValid(sameData(versions[0], grant.intent))
  const definitions = new Map(
    versions.map((v, i) => {
      requireValid(v.revision === grant.intent.revision + i && v.id === current.id)
      return [v.revision, compile(v)]
    }),
  )
  requireValid(
    sameData(
      plans.map((p) => p.definition),
      definitions.get(current.revision),
    ),
  )
  const all = [...history, ...plans]
  requireValid(
    all.filter((p) => p.substituted).length === data.replacements &&
      data.disputed.every((id) => orders.some((o) => o.id === id && o.evidence)),
  )
  requireValid(
    new Set(all.map((p) => p.ticket.approval)).size === all.length && all.length === data.serial,
  )
  for (const p of all) {
    const t = p.ticket,
      d = p.definition
    requireValid(
      t.approval <= data.serial &&
        t.generation <= generation &&
        t.lineage === grant.lineage &&
        t.grant === grant.grant &&
        t.intent === current.id &&
        t.plan === p.id &&
        d.id === p.id &&
        t.step === d.step &&
        t.planRevision === p.revision &&
        definitions.get(t.revision)?.some((def) => sameData(def, d)) &&
        d.candidates.some((s) => sameData(s, t.selected)) &&
        sameData(
          t.scope,
          grant.mode === 'scope'
            ? { candidates: d.candidates, replacements: d.replacements, limit: grant.replacements }
            : undefined,
        ) &&
        p.checks.every((key, i) => t.selected.requires[i] === key),
    )
  }
  requireValid(
    plans.every((p) => p.ticket.revision === current.revision) && history.every((p) => p.closed),
  )
  for (const p of plans) {
    requireValid(
      p.closed ||
        p.ticket.generation === generation ||
        orders.some((o) => o.review.approval === p.ticket.approval),
    )
  }
  for (const d of data.denied) requireValid(all.some((p) => p.approved && sameData(p.ticket, d.review)))
  const ids = [...orders, ...data.denied].map((o) => o.id)
  requireValid(
    new Set(ids).size === ids.length &&
      new Set(orders.map((o) => o.review.approval)).size === orders.length,
  )
  const zero = combine(grant.limits)
  for (const o of orders) {
    const p = all.find((x) => x.ticket.approval === o.review.approval)
    requireValid(
      p?.approved &&
        sameData(p.ticket, o.review) &&
        sameData(p.checks, o.review.selected.requires) &&
        o.generation <= generation &&
        o.generation === (o.transfers.at(-1) ?? o.review.generation) &&
        o.transfers.every((g, i) => g > (o.transfers[i - 1] ?? o.review.generation)) &&
        within(o.cap, o.review.selected.limits),
    )
    if (o.status === 'accepted')
      requireValid(
        !p.closed && !data.revoked && plans.includes(p) && !o.evidence && o.recordRevision === 1,
      )
    if (o.status === 'pending' && !o.evidence) {
      o.status = 'unknown'
      o.recordRevision++
    }
    if (o.evidence) {
      const evidence = o.evidence
      requireValid(
        !orders.some(
          (other) =>
            other !== o &&
            other.evidence?.peer === evidence.peer &&
            sameData(other.evidence.message, evidence.message),
        ),
      )
    }
    if (o.evidence)
      requireValid(
        validProof(o.evidence, grant, o.review.selected, o.cap) &&
          (pending(o) || o.status === o.evidence.status),
      )
    if (o.status === 'applied') requireValid(o.evidence?.status === 'applied')
    if (o.status !== 'accepted') requireValid(o.recordRevision >= 2)
    requireValid(
      sameData(o.reserved, pending(o) || o.status === 'accepted' ? o.cap : zero) &&
        sameData(o.spent, o.status === 'applied' ? o.evidence?.cost : zero),
    )
  }
  requireValid(
    sameData(data.spent, combine(zero, ...orders.map((o) => o.spent))) &&
      sameData(data.reserved, combine(zero, ...orders.map((o) => o.reserved))) &&
      within(combine(zero, data.reserved, data.spent), grant.limits),
  )
  return data
}
