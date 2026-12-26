import { z } from 'zod'
import { sameData, freeze, checkTree } from '../declarations.js'
import { qualifiedId } from '../identifier.js'
import { lastSimulationTick } from '../chrono/ticks.js'
import { EngineFault, issue, type EngineIssue, type Result } from '../result.js'

// Structural ports let hosts that only use fixed-step worlds omit the optional
// Execution runtime. Only trusted runtime factories cross the ownership boundary.
type Scope = Readonly<{ id: string; generation: number }>
export type Stamp = Readonly<{
  scope: Scope
  clock: string
  source: readonly string[]
  at: number
  revision: number
}>
type Cut = Readonly<{ scope: Scope; through: number; revision: number }>
export type Request = Readonly<{
  id: number
  through: number
  inputs?: readonly Stamp[]
  cuts?: Readonly<Record<string, Cut>>
  channel?: string
}>
type Ticket = Readonly<{
  scope: Scope
  at: number
  path: readonly string[]
  run: number
  attempt: number
  clock: string
}>
export type Notice = Readonly<{
  turn: readonly { ticket: Ticket }[]
  outputs: readonly Stamp[]
  receipt:
    { status: 'committed'; warnings: readonly EngineIssue[] } | { status: 'failed'; error: EngineIssue }
}>
type Report = Readonly<{
  notices: readonly Notice[]
  pending: readonly Ticket[]
  waiting: readonly { at: number; reason: 'paused' | 'budget' | 'input'; path: readonly string[] }[]
  stopped: boolean
}>
type Child =
  | { kind: 'group'; pause: 'inherit' | 'independent'; children: readonly Child[] }
  | {
      kind: 'unit'
      clock: string
      when: { kind: string }
      reads: Readonly<Record<string, { mode: string; initial?: string; map?: string }>>
    }
export type Plan = {
  document: {
    root: { children: readonly Child[] }
    sources: Readonly<Record<string, { clock: string }>>
  }
}
export type Program = {
  scope: Scope
  sources?: Readonly<Record<string, { scope: Scope; source: readonly string[] }>>
}
export type Owner = {
  read(): { scope: Scope; tick: number; at: number; state: unknown; stopped: boolean }
  advance(q: Omit<Request, 'id'> & { seq: number; clock: string; maxTurns?: number }): Result<Report>
  nextDue(clock: string): Result<number | null>
  setPaused(paused: boolean): Result<void>
  dispose(): void
}

export type Room<P extends Plan, U extends Program> = Readonly<{ plan: P; program: U; clock: string }>
export type Factory<P extends Plan, U extends Program, W extends Owner = Owner> = {
  openExecutionWorld(plan: P, program: U): Result<W>
}
export type Instant = Readonly<{
  tick: number
  at: number
  outputs: readonly { port: string; revision: number }[]
}>
export type FailurePoint = Readonly<{
  at: number
  path: readonly string[]
  code: string
  pending?: Ticket
}>
export type Inspection = Readonly<{
  ownerTerm: number
  tick: number
  at: number
  state: unknown
  stopped: boolean
  failure?: FailurePoint
  warnings: readonly string[]
}>

export function deny(code: string): never {
  throw new EngineFault(issue('hosting.' + code, { kind: 'rejection' }))
}
export function take<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export function only(value: object, keys: string[]) {
  if (!value || typeof value !== 'object' || Object.keys(value).some((k) => !keys.includes(k)))
    deny('unsupported')
}
export const count = z.int().nonnegative()
export const time = count.max(lastSimulationTick)
const key = qualifiedId(0)
const scope = z.strictObject({ id: z.string().min(1), generation: count })
const stamp = z.strictObject({
  scope,
  clock: key,
  source: z.array(z.string().min(1)).min(1),
  at: time,
  revision: count,
})
const request = z.strictObject({
  id: count.positive(),
  through: time,
  channel: key.optional(),
  inputs: z.array(stamp).default([]),
  cuts: z.record(key, z.strictObject({ scope, through: time, revision: count })).default({}),
})
export function original(input: Request) {
  checkTree(input)
  return freeze(request.parse(input))
}

// Reject unsupported clocks and reads before opening the first owner. A host
// never accepts a live world (including a zero-tick restored world) as a room.
export function validate(room: Room<Plan, Program>, tape?: readonly Stamp[]) {
  if (!key.safeParse(room.clock).success || !room.plan?.document?.root || !room.program?.scope)
    deny('unsupported')
  only(room.program, ['scope', 'state', 'work', 'schema', 'sources', 'initial', 'authorize'])
  const {
    clock,
    plan: { document },
    program,
  } = room
  function visit(children: readonly Child[]) {
    for (const child of children) {
      if (child.kind === 'group') {
        if (child.pause === 'independent') deny('unsupported')
        visit(child.children)
      } else if (
        child.clock !== clock ||
        (tape &&
          (child.when.kind === 'request' ||
            Object.values(child.reads).some((r) => r.map || (r.mode === 'hold' && !r.initial))))
      )
        deny('unsupported')
    }
  }
  visit(document.root.children)
  if (tape === undefined) return
  if (Object.values(document.sources).some((s) => s.clock !== clock)) deny('unsupported')
  checkTree(tape)
  const checked = z.array(stamp).safeParse(tape)
  if (!checked.success) deny('unsupported')
  const prior = new Map<string, Stamp>()
  for (const input of checked.data) {
    const name = Object.keys(document.sources).find((name) => {
      const bound = program.sources?.[name]
      return bound && sameData(bound.scope, input.scope) && sameData(bound.source, input.source)
    })
    if (!name || input.clock !== clock) deny('unsupported')
    const prev = prior.get(name)
    if (prev && (prev.at > input.at || prev.revision >= input.revision)) deny('unsupported')
    prior.set(name, input)
  }
  return freeze(checked.data)
}

export function track(owner: Owner, ownerTerm: number) {
  let failure: FailurePoint | undefined
  const warnings: string[] = []
  const fail = (at: number, path: readonly string[], code: string, pending?: Ticket) => {
    failure ??= freeze({ at, path: [...path], code, ...(pending && { pending }) })
  }
  return {
    fail,
    get failure() {
      return failure
    },
    inspect(): Inspection {
      const { tick, at, state, stopped } = owner.read()
      return freeze({
        ownerTerm,
        tick,
        at,
        state,
        stopped,
        ...(failure && { failure }),
        warnings: [...warnings],
      })
    },
    record(n: Notice, tick: number): Instant | undefined {
      if (n.receipt.status === 'failed') {
        const { at, path } = n.turn.at(-1)!.ticket
        fail(at, path, n.receipt.error.code)
        return
      }
      for (const warning of n.receipt.warnings) warnings.push(warning.code)
      return freeze({
        tick,
        at: n.turn[0].ticket.at,
        outputs: n.outputs.map((o) => ({ port: o.source.at(-1)!, revision: o.revision })),
      })
    },
  }
}

// Reject reentrant host calls while a transition is only partially prepared.
export function guard() {
  let busy = false,
    closed = false
  return {
    run<T>(fn: () => T, closing = false) {
      if (busy) deny('busy')
      if (closed && !closing) deny('closed')
      busy = true
      try {
        return fn()
      } finally {
        busy = false
      }
    },
    close(fn: () => void) {
      this.run(() => {
        if (closed) return
        closed = true
        fn()
      }, true)
    },
  }
}
