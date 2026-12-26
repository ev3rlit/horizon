import { checkTree, freeze, sameData } from '../declarations.js'
import { err, issue, ok } from '../result.js'
import { editIntentArguments } from './approval.js'
import {
  combine,
  compilePlans,
  decodeArchive,
  grantSchema,
  identifier,
  pending,
  requireValid,
  validProof,
  within,
  type Archive,
  type Order,
  type Plan,
} from './delegation-state.js'
import type {
  DelegationEvidence,
  DelegationHost,
  DelegationPolicy,
  DelegationReview,
  DelegatedStep,
  DelegatedPlan,
} from './delegation-types.js'

function matches(a: unknown, b: unknown) {
  try {
    checkTree(a)
    return sameData(a, b)
  } catch {
    return false
  }
}

/** Own one grant and its coexisting plans. Bind authenticated principals and trusted owner callbacks
 * on the server. Persist only the private read snapshot in the same transaction as the game. */
export function createDelegationHost(policy: DelegationPolicy, saved?: unknown): DelegationHost {
  const { generate, validate, inspect, budget, publicId, ...binding } = policy
  identifier.parse(publicId)
  checkTree(binding)
  const grant = freeze(grantSchema.parse(binding))
  const { owner, delegate, limits } = grant
  const access = (who: string) => (Object.hasOwn(grant.access, who) ? grant.access[who] : undefined)
  let generations = 0
  function compile(current: Archive['intent']) {
    return compilePlans(
      {
        generate(intent) {
          generations++
          return generate(intent)
        },
        validate,
      },
      grant,
      current,
    )
  }
  const zero = combine(limits)
  const state: Archive =
    saved !== undefined
      ? decodeArchive(saved, grant, compile)
      : {
          version: 1,
          binding: grant,
          generation: 1,
          intent: grant.intent,
          revoked: false,
          disputed: [],
          serial: 0,
          requests: 0,
          replacements: 0,
          reserved: zero,
          spent: zero,
          orders: [],
          denied: [],
          plans: [],
          history: [],
          previous: [],
        }
  let busy = false
  const authorized = (who: string) => who === delegate && !state.revoked && access(who)?.execute === true
  const plan = (id: string) => state.plans.find((p) => p.id === id)
  const order = (id: string) => state.orders.find((o) => o.id === id)
  const accepted = (p: Plan) => state.orders.find((o) => o.review.approval === p.ticket.approval)
  const frozen = <T>(v: T) => freeze(structuredClone(v))
  function makePlan(d: DelegatedPlan, selected = d.candidates[0], approved = false): Plan {
    const revision = (state.history.findLast((p) => p.id === d.id)?.revision ?? 0) + 1
    return {
      id: d.id,
      revision,
      definition: d,
      approved,
      closed: false,
      substituted: approved,
      checks: [],
      ticket: freeze({
        execution: publicId,
        ...(grant.mode === 'scope'
          ? {
              scope: {
                candidates: d.candidates,
                replacements: d.replacements,
                limit: grant.replacements,
              },
            }
          : {}),
        lineage: grant.lineage,
        grant: grant.grant,
        intent: state.intent.id,
        generation: state.generation,
        revision: state.intent.revision,
        plan: d.id,
        planRevision: revision,
        step: d.step,
        selected,
        approval: ++state.serial,
      }),
    }
  }
  if (saved === undefined) state.plans = compile(state.intent).map((d) => makePlan(d))
  if (saved !== undefined) {
    requireValid(Number.isSafeInteger(++state.generation))
    const lostExecution = state.binding.access[delegate]?.execute === true && !authorized(delegate)
    state.binding = grant
    if (lostExecution && !state.revoked) {
      state.revoked = true
      for (const p of state.plans) close(p, 'cancelled')
    }
    state.plans = state.plans.map((p) => {
      if (p.closed || accepted(p)) return p
      p.closed = true
      state.history.push(p)
      return makePlan(p.definition, p.ticket.selected)
    })
  }
  for (const p of state.plans) freeze(p.ticket)
  function totals() {
    state.requests = state.orders.length
    state.spent = combine(limits, ...state.orders.map((r) => r.spent))
    state.reserved = combine(limits, ...state.orders.map((r) => r.reserved))
  }
  function transition(o: Order, status: Order['status'], evidence?: DelegationEvidence) {
    if (o.status === status) return status
    o.status = status
    o.recordRevision++
    if (evidence) o.evidence = frozen(evidence)
    if (!pending(o)) {
      o.reserved = zero
      if (status === 'applied') o.spent = evidence!.cost
    }
    totals()
    return status
  }
  function close(p: Plan, reason: 'rejected' | 'cancelled') {
    p.closed = true
    const o = accepted(p)
    if (o?.status === 'accepted') transition(o, reason)
  }
  function retire(p: Plan, selected: DelegatedStep, approved: boolean) {
    close(p, 'rejected')
    state.history.push(p)
    const next = makePlan(p.definition, selected, approved)
    state.plans[state.plans.indexOf(p)] = next
    return next.ticket
  }
  function live(t: DelegationReview) {
    const p = plan(t?.plan)
    return p && !p.closed && t.generation === state.generation && matches(t, p.ticket) ? p : undefined
  }
  function sample(step: DelegatedStep) {
    try {
      const info = inspect(step, frozen(state.intent))
      checkTree(info)
      if (info.allowed === false) {
        // A withdrawal invalidates the original approval even if the permission returns.
        for (const p of state.plans) {
          if (!p.closed && p.approved && sameData(p.ticket.selected, step)) close(p, 'rejected')
        }
      }
      if (
        info.allowed === true &&
        info.satisfied === false &&
        Number.isSafeInteger(info.timeUs) &&
        info.timeUs >= grant.startUs &&
        info.timeUs < grant.expiresUs &&
        info.timeUs <= grant.throughUs
      )
        return info
    } catch {
      /* Missing owner facts cannot authorize the operation. */
    }
  }
  function quote(step: DelegatedStep, through = step.requires.length) {
    const info = sample(step)
    if (
      info?.available !== true ||
      !info.cost ||
      !within(info.cost, step.limits) ||
      !step.requires
        .slice(0, through)
        .every((name) => Array.isArray(info.passed) && info.passed.includes(name))
    )
      return
    return frozen(info.cost)
  }
  function fits(cost: Record<string, number>, own?: Order) {
    const next = combine(
      limits,
      state.spent,
      cost,
      ...state.orders.filter((o) => o !== own).map((o) => o.reserved),
    )
    if (!within(next, limits)) return false
    if (!budget) return true
    try {
      const ceiling = budget(frozen(state.intent))
      checkTree(ceiling)
      return within(ceiling, ceiling) && within(next, ceiling)
    } catch {
      return false
    }
  }
  function guard<T>(fallback: T, fn: () => T): T {
    if (busy) return fallback
    busy = true
    try {
      return fn()
    } finally {
      busy = false
    }
  }
  const blocked = () => state.disputed.length > 0 || state.orders.some(pending)
  function reconcile(id: string, evidence: DelegationEvidence, internal = false) {
    const o = order(id)
    if (!o?.evidence) return 'conflict'
    if (!matches(evidence, o.evidence)) {
      // Only the trusted recovery process can quarantine conflicting owner records.
      if (
        internal &&
        evidence?.peer === o.evidence.peer &&
        matches(evidence.message, o.evidence.message) &&
        !state.disputed.includes(id)
      )
        state.disputed.push(id)
      return 'conflict'
    }
    if (state.disputed.includes(id)) return 'conflict'
    if (o.status === 'pending') return transition(o, o.evidence.status, o.evidence)
    return o.status
  }
  return {
    read: () => frozen(state),
    generations: () => generations,
    intent(who) {
      if (access(who)?.read && (who !== delegate || !state.revoked)) return frozen(state.intent)
    },
    order(who, id) {
      const o = order(id)
      if (!o) return
      const header = { id: publicId, ref: id, recordRevision: o.recordRevision, status: o.status }
      if (who === owner && access(who)?.read)
        return frozen({
          ...header,
          intentRevision: o.review.revision,
          reserved: o.reserved,
          spent: pending(o) || o.status === 'accepted' ? null : o.spent,
        })
      if (authorized(who)) return header
    },
    edit(who, change) {
      const deny = () => err(issue('interface.denied', { kind: 'rejection' }))
      const a = access(who)
      if (busy || !a?.read || !a.edit.length || (who === delegate && state.revoked)) return deny()
      const { revision, arguments: args, id } = state.intent
      const edit = editIntentArguments({ revision, arguments: args }, change, a.edit)
      if (!edit.ok || edit.value.revision === revision) return edit
      busy = true
      try {
        const next = { id, ...edit.value }
        const definitions = compile(next)
        for (const p of state.plans) close(p, 'rejected')
        state.history.push(...state.plans)
        state.previous.push(state.intent)
        state.intent = next
        state.plans = definitions.map((d) => makePlan(d))
        return ok(edit.value)
      } catch {
        return err(issue('intent.target', { kind: 'rejection', phase: 'validation' }))
      } finally {
        busy = false
      }
    },
    review(who, id) {
      const p = plan(id)
      if (who === owner && access(who)?.read && !state.revoked && p && !p.closed) return p.ticket
    },
    approve(who, t) {
      return guard(false, () => {
        const p = live(t)
        if (
          !p ||
          p.ticket !== t ||
          who !== owner ||
          !access(owner)?.read ||
          !authorized(delegate) ||
          p.approved ||
          !sample(t.selected)
        )
          return false
        p.approved = true
        return true
      })
    },
    revise(who, t, action) {
      if (busy || who !== owner || state.revoked) return false
      const p = live(t)
      const choice = p?.definition.candidates.find((s) => s.action === action)
      if (!p || !choice || t !== p.ticket || action === t.selected.action) return false
      retire(p, choice, false)
      return true
    },
    replace(who, id, action) {
      return guard<DelegationReview | undefined>(undefined, () => {
        const p = plan(id)
        if (
          !authorized(who) ||
          grant.mode !== 'scope' ||
          state.replacements >= grant.replacements ||
          !p?.approved ||
          p.closed ||
          accepted(p) ||
          blocked()
        )
          return
        const prior = p.ticket.selected
        const next = p.definition.candidates.find((s) => s.action === action)
        if (
          !next ||
          !p.definition.replacements.some((r) => r.from === prior.action && r.to === action) ||
          sample(prior)?.available !== false ||
          !quote(next)
        )
          return
        state.replacements++
        return retire(p, next, true)
      })
    },
    check(who, t, key) {
      return guard(false, () => {
        const p = live(t)
        if (
          !authorized(who) ||
          !p?.approved ||
          accepted(p) ||
          t.selected.requires[p.checks.length] !== key ||
          !quote(p.ticket.selected, p.checks.length + 1)
        )
          return false
        if (!p.checks.includes(key)) p.checks.push(key)
        return true
      })
    },
    submit(who, id, t) {
      return guard<string>('conflict', () => {
        if (!authorized(who)) return 'denied'
        if (!identifier.safeParse(id).success || t?.generation !== state.generation) return 'conflict'
        const prior = order(id)
        if (prior) return matches(t, prior.review) ? prior.status : 'conflict'
        const denial = state.denied.find((d) => d.id === id)
        if (denial) return matches(t, denial.review) ? 'rejected' : 'conflict'
        const p = live(t)
        if (!p || accepted(p)) return 'conflict'
        if (!p.approved) return 'denied'
        if (blocked() || !p.ticket.selected.requires.every((key) => p.checks.includes(key)))
          return 'rejected'
        const reserved = quote(p.ticket.selected)
        if (!reserved) return 'rejected'
        if (state.requests >= grant.requests || !fits(reserved)) {
          state.denied.push({ id, review: p.ticket })
          return 'rejected'
        }
        state.orders.push({
          id,
          review: p.ticket,
          status: 'accepted',
          reserved,
          spent: zero,
          cap: reserved,
          generation: state.generation,
          recordRevision: 1,
          transfers: [],
        })
        totals()
        return 'accepted'
      })
    },
    async commit(who, id, apply) {
      if (busy) return 'conflict'
      if (!authorized(who)) return 'denied'
      const o = order(id)
      if (!o || o.generation !== state.generation) return 'conflict'
      if (o.status !== 'accepted') return o.status
      if (blocked()) return 'pending'
      busy = true
      try {
        const p = plan(o.review.plan)
        const selected = o.review.selected
        const cost = quote(frozen(selected))
        if (
          !p?.approved ||
          p.closed ||
          !sameData(o.review, p.ticket) ||
          !selected.requires.every((key) => p.checks.includes(key)) ||
          !cost ||
          !within(cost, o.reserved) ||
          !fits(cost, o)
        )
          return transition(o, 'rejected')
        try {
          const report = await apply(frozen(o), cost)
          checkTree(report)
          const { status, evidence } = report
          if (status === 'rejected' && !evidence) return transition(o, status)
          if (
            !evidence ||
            !validProof(evidence, grant, selected, cost) ||
            state.orders.some(
              (r) =>
                r.evidence?.peer === evidence.peer && sameData(r.evidence.message, evidence.message),
            ) ||
            (evidence.status === 'applied' && !sameData(cost, evidence.cost)) ||
            (status !== 'pending' && status !== evidence.status)
          )
            return transition(o, 'unknown')
          return transition(o, status, frozen(evidence))
        } catch {
          return transition(o, 'unknown')
        }
      } finally {
        busy = false
      }
    },
    resolve(who, id, evidence) {
      if (who !== delegate || state.revoked || !access(who)?.resolve) return 'denied'
      return guard<string>('conflict', () => reconcile(id, evidence))
    },
    recover(id, evidence) {
      return guard<string>('conflict', () => reconcile(id, evidence, true))
    },
    unknown(id) {
      const o = order(id)
      if (busy || o?.status !== 'pending') return false
      delete o.evidence
      transition(o, 'unknown')
      return true
    },
    resume(who, id) {
      return guard(false, () => {
        const o = order(id)
        if (
          !o ||
          who !== owner ||
          !authorized(delegate) ||
          o.status !== 'accepted' ||
          blocked() ||
          o.generation >= state.generation
        )
          return false
        const cost = quote(frozen(o.review.selected))
        if (!cost || !within(cost, o.cap) || !fits(cost, o)) {
          transition(o, 'rejected')
          return false
        }
        o.generation = state.generation
        o.transfers.push(state.generation)
        return true
      })
    },
    cancel(who, id) {
      const p = plan(id)
      if (busy || who !== owner || !p || p.closed) return false
      close(p, 'cancelled')
      return true
    },
    revoke(who) {
      if (busy || who !== owner || state.revoked) return false
      state.revoked = true
      for (const p of state.plans) close(p, 'cancelled')
      return true
    },
  }
}
