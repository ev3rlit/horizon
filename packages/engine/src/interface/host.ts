import { checkTree, freeze, sameData } from '../declarations.js'
import type { createInterfaceEvents } from './events.js'
import type { InterfaceSnapshot } from './ports.js'
import { projections } from './projection.js'
import {
  interfaceCallSchema,
  type InterfaceCall,
  type InterfaceReply,
  type PublicDescription,
  type PublicReceipt,
  type PublicTarget,
  type PublicView,
} from './public.js'

type Medium = 'cli' | 'mcp' | 'hud'
type Outcome = Pick<PublicReceipt, 'status' | 'delivery' | 'effectAt' | 'reason' | 'expired'>
export type InterfaceEndpoint = {
  /** Sample the live owner's currently authorized fields, actions, stamp and predicate. */
  observe(): InterfaceSnapshot
  /** Apply one authorized input and describe commitment independently from delivery. */
  submit?(inputId: string, action: string, value: number): Outcome
  events?: ReturnType<typeof createInterfaceEvents>
}
export type InterfaceBinding = {
  subject: string
  control: boolean
  targets: Readonly<Record<string, InterfaceEndpoint>>
}
type Order = {
  actor: string
  id: string
  action: string
  value: number
  ref: string
  result: Outcome
  revision: number
  delegate?: string
  confirming?: boolean
  read?: () => Outcome
  authorized?: () => boolean
  confirm?: () => Outcome | undefined
}
export type InterfaceHandoff = {
  actor: string
  delegate: string
  id: string
  action: string
  value: number
  result: Outcome
  /** Read the current outcome without exchanging or settling a write. */
  read(): Outcome
  /** Verify that the original delegate is still entitled to this result. */
  authorized(): boolean
  /** Reconcile only the original write held by the owner. */
  confirm(): Outcome | undefined
}

const fail = (code: string): InterfaceReply => ({ ok: false, error: { code } })
const unavailable = () => fail('interface.unavailable')
const denied = () => fail('permission.denied')
const stale = () => fail('interface.stale')
const ok = (value: unknown): InterfaceReply => ({ ok: true, value: freeze(value) })
const opaque = () => globalThis.crypto.randomUUID()

/** Share authorized views and request identities within a single live execution.
 * Keep this host and its authentication methods private. Replace it when restoring a run. */
export function createBoundHost(descriptions: Readonly<Record<string, PublicDescription>>) {
  const cache = projections(descriptions)
  const requests = new Map<string, Order>()
  const inputs = new Map<string, Order>()
  const sessions = new Set<() => void>()
  const counters = {
    checks: 0,
    reads: 0,
    submissions: 0,
    confirmations: 0,
    delivered: { hud: 0, cli: 0, mcp: 0 },
  }
  let closed = false
  const unknown: Outcome = { status: 'unknown', delivery: 'unconfirmed' }

  /** Attach one already-submitted delegated order and return its public locator. */
  function track(input: InterfaceHandoff) {
    const plan = cache.plans.get(input.id)
    if (closed || !plan || !Object.hasOwn(plan.definition.actions, input.action))
      throw Error('interface.unavailable')
    const ref = opaque()
    requests.set(ref, { ...input, result: { ...input.result }, ref, revision: 0 })
    return ref
  }

  /** Bind transport permissions to host-owned ports. A caller cannot select its own subject. */
  function connect(initial: InterfaceBinding) {
    if (closed) throw Error('interface.closed')
    let binding = initial
    let scope = {}
    let active = true
    let sequence = 0
    const listeners = new Set<() => void>()
    const bases = new Map<string, { view: PublicView; token: string }>()
    function reset(next?: InterfaceBinding) {
      if (!active) return
      active = false
      cache.forget(scope)
      for (const endpoint of Object.values(binding.targets)) endpoint.events?.forget(scope)
      scope = {}
      sequence++
      bases.clear()
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          /* One receiver cannot retain another receiver's privileges. */
        }
      }
      if (next && !closed) {
        binding = next
        active = true
      } else {
        sessions.delete(close)
        listeners.clear()
      }
    }
    const close = () => reset()
    sessions.add(close)
    function port(id: string) {
      return Object.hasOwn(binding.targets, id) && cache.plans.has(id) ? binding.targets[id] : undefined
    }
    function observe(id: string) {
      const endpoint = port(id)
      if (!endpoint) return
      const epoch = scope
      const s = endpoint.observe()
      if (!active || scope !== epoch || s.subject !== binding.subject) return
      const view = cache.resolve(scope, id, s)
      if (!view || bases.get(id)?.view !== view) bases.delete(id)
      return view
    }
    function permits(view: PublicView, action: string) {
      return Object.hasOwn(view.actions, action)
    }
    function receipt(r: Order, view: PublicView) {
      if (r.actor !== binding.subject || !permits(view, r.action)) return unavailable()
      const {
        ref,
        id,
        action,
        value,
        result,
        result: { status, delivery },
      } = r
      const { reasons } = cache.plans.get(id)!
      const data: PublicReceipt = {
        ref,
        id,
        action,
        value,
        unit: view.actions[action].value.unit,
        resultRevision: r.revision,
        accepted: true,
        status,
        delivery,
      }
      if (status === 'applied' && result.effectAt) {
        const { commit, timeUs } = result.effectAt
        data.effectAt = { commit, timeUs }
      }
      if (status === 'rejected' && result.reason && reasons?.includes(result.reason))
        data.reason = result.reason
      if (status === 'unknown' && result.expired) data.expired = true
      return ok(data)
    }
    function read(id: string, control: boolean) {
      const endpoint = port(id)
      if (!endpoint) return unavailable()
      const view = observe(id)
      if (!view) return stale()
      const canSubmit = control && !!endpoint.submit && Object.keys(view.actions).length > 0
      const links = Array.from(requests.values())
        .filter((r) => r.actor === binding.subject && r.id === id && permits(view, r.action))
        .map((r) => r.ref)
      if (canSubmit && !bases.has(id)) bases.set(id, { view, token: opaque() })
      const data: PublicTarget = {
        view,
        canSubmit,
        requests: links,
        ...(canSubmit ? { basis: bases.get(id)!.token } : {}),
        ...(endpoint.events ? { eventCursor: endpoint.events.cursor(scope) } : {}),
      }
      counters.reads++
      return ok(data)
    }
    function request(ref: string, confirm: boolean) {
      const r = requests.get(ref)
      if (!r) return unavailable()
      const epoch = scope
      const update = (next: Outcome) => {
        if (!sameData(next, r.result)) {
          r.result = structuredClone(next)
          r.revision++
        }
      }
      if (r.delegate === binding.subject) {
        if (!r.authorized?.()) return unavailable()
        if (r.read) update(r.read())
        if (confirm && r.confirm && r.result.status === 'unknown' && !r.result.expired) {
          if (r.confirming) return fail('interface.conflict')
          if (!r.authorized() || epoch !== scope || !active) return unavailable()
          r.confirming = true
          try {
            counters.confirmations++
            const next = r.confirm()
            if (!next) return unavailable()
            update(next)
          } finally {
            r.confirming = false
          }
        }
        if (!r.authorized()) return unavailable()
        return ok({ ref, status: r.result.status })
      }
      if (r.actor !== binding.subject) return unavailable()
      if (r.read) update(r.read())
      const view = observe(r.id)
      if (!view || !permits(view, r.action)) return unavailable()
      if (confirm) return denied()
      return receipt(r, view)
    }

    function run({ id, action, inputId, value, basis }: Extract<InterfaceCall, { op: 'run' }>) {
      const endpoint = port(id)
      if (!endpoint) return unavailable()
      const view = observe(id)
      if (!view) return stale()
      if (!permits(view, action) || !endpoint.submit) return denied()
      const actor = binding.subject
      const token = JSON.stringify([actor, inputId])
      const prior = inputs.get(token)
      if (prior) {
        if (prior.id !== id || prior.action !== action || prior.value !== value)
          return fail('interface.conflict')
        return receipt(prior, view)
      }
      if (bases.get(id)?.token !== basis) return stale()
      const { min, max } = view.actions[action].value
      if (value < min || value > max) return fail('schema.invalid')
      // Reserve before entering user code. A synchronous reentry sees this pending record.
      const ref = opaque()
      const order: Order = { actor, id, ref, action, value, revision: 0, result: unknown }
      inputs.set(token, order)
      requests.set(ref, order)
      counters.submissions++
      try {
        order.result = structuredClone(endpoint.submit(inputId, action, value))
      } catch {
        // An exception can follow a commit. Never release or resubmit this input.
        order.result = unknown
      }
      if (!active || endpoint !== port(id) || actor !== binding.subject) return stale()
      const after = observe(id)
      return after ? receipt(order, after) : unavailable()
    }

    function processCall(raw: InterfaceCall, readOnly: boolean): InterfaceReply {
      checkTree(raw)
      const parsed = interfaceCallSchema.safeParse(raw)
      if (!parsed.success) return fail('schema.invalid')
      const c = parsed.data
      counters.checks++
      const control = binding.control && !readOnly
      if ((c.op === 'run' || c.op === 'confirm') && !control) return denied()
      switch (c.op) {
        case 'list':
          return ok({
            targets: [...cache.plans]
              .filter(([id]) => port(id))
              .map(([id, plan]) => ({ id, title: plan.title })),
          })
        case 'get':
          return read(c.id, control)
        case 'run':
          return run(c)
        case 'request':
        case 'confirm':
          return request(c.ref, c.op === 'confirm')
        case 'events': {
          const stream = port(c.id)?.events
          if (!stream) return unavailable()
          if (!observe(c.id)) return stale()
          const value = stream.read(scope, c.after)
          return value ? ok(value) : fail('interface.resync')
        }
      }
    }

    function dispatch(call: InterfaceCall, medium: Medium = 'hud', readOnly = false): InterfaceReply {
      if (!active || closed) return unavailable()
      const epoch = scope
      sequence++
      try {
        const reply = processCall(call, readOnly)
        if (!active || scope !== epoch || closed) return stale()
        counters.delivered[medium]++
        return freeze(reply)
      } catch {
        return unavailable()
      }
    }
    return {
      dispatch,
      call: (call: InterfaceCall) => dispatch(call),
      /** Queue a response only while this binding and its latest query remain current. */
      defer(call: InterfaceCall) {
        const epoch = scope
        const current = sequence + 1
        const result = dispatch(call)
        return () => (active && !closed && scope === epoch && sequence === current ? result : undefined)
      },
      onReset(fn: () => void) {
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      },
      replace: (next: InterfaceBinding) => reset(next),
      close,
    }
  }
  return {
    connect,
    track,
    stats: () => ({ ...counters, delivered: { ...counters.delivered }, builds: cache.builds() }),
    close() {
      closed = true
      for (const end of sessions) end()
      requests.clear()
      inputs.clear()
    },
  }
}
