/**
 * Lease independent manual environments and retain ordered, idempotent batch results.
 * @module
 */
import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { deny } from '../network/actions.js'
import { attempt, ok, err, issue, type Result } from '../result.js'

const count = z.int().min(0).max(0xffffffff)
const positive = count.min(1)
const labels = z.array(z.string().min(1).max(128)).nonempty().refine(unique)
const space = z.strictObject({
  protocol: z.literal(1),
  task: id,
  fields: labels,
  seats: z
    .array(z.strictObject({ name: id, actions: labels }))
    .nonempty()
    .refine((rows) => unique(rows.map((s) => s.name))),
})
const limits = z.strictObject({ capacity: positive, history: positive, maxRows: positive })
const open = z.strictObject({ space, slots: z.array(id).nonempty().refine(unique) })
const address = { session: id, request: positive }
const token = z.strictObject({ slot: id, generation: count, episode: count, decision: count })
const resetRow = z.strictObject({ token, seed: count })
const stepRow = z.strictObject({ token, actions: z.array(count) })
const point = z.strictObject({
  observation: z.array(z.number()),
  mask: z.array(z.boolean()),
  reward: z.number(),
  ticks: count,
  atUs: z.int().nonnegative(),
  reason: z.enum(['initial', 'decision', 'victory', 'defeat', 'draw', 'limit']),
})

function unique(items: string[]) {
  return new Set(items).size === items.length
}

export type TrainingSpace = z.infer<typeof space>
export type TrainingLimits = z.infer<typeof limits>
export type TrainingToken = z.infer<typeof token>
export type TrainingPoint = z.infer<typeof point>
type Address = { session: string; request: number }
type Reset = Address & { rows: z.infer<typeof resetRow>[] }
type Step = Address & { rows: z.infer<typeof stepRow>[] }
type Async<T> = Promise<T> | T

export interface TrainingLease {
  /** Start a new episode and read its first public observation without advancing time. */
  reset(seed: number): Async<TrainingPoint>
  /** Apply one joint action in negotiated seat order and stop at the first decision or terminal. */
  step(actions: readonly number[]): Async<TrainingPoint>
  /** Return this private environment to its owner exactly once. */
  close(): void
}

export type TrainingRow = Readonly<
  {
    token: TrainingToken
  } & (
    | { status: 'ready' | 'terminal'; point: TrainingPoint }
    | { status: 'rejected' | 'unknown'; code: string }
  )
>

export type TrainingBatch = Readonly<
  Address & {
    status: 'completed' | 'pending' | 'rejected'
    code?: string
    rows: readonly TrainingRow[]
  }
>

export interface TrainingSessions {
  /** Negotiate the exact task, seat and field order before reserving any environments. */
  openSession(
    input: z.infer<typeof open>,
  ): Result<{ session: string; space: TrainingSpace; tokens: TrainingToken[]; limits: TrainingLimits }>
  /** Reset only the named slots. Use current tokens and a new request number. */
  resetBatch(input: Reset): Promise<Result<TrainingBatch>>
  /** Execute independent matches in one batch. A second call with the same body never advances them. */
  stepBatch(input: Step): Promise<Result<TrainingBatch>>
  /** Query progress or a retained result without driving a clock. */
  getResult(input: Address): Result<TrainingBatch>
  /** Fence new work, wait for an accepted batch and release all of its leases. */
  closeSession(session: string): Promise<Result<boolean>>
}

type Slot = { lease: TrainingLease; token: TrainingToken; point?: TrainingPoint; uncertain?: boolean }
type Entry = { kind: 'step' | 'reset'; input: Reset | Step; reply: TrainingBatch }
type Session = {
  slots: Map<string, Slot>
  history: Map<number, Entry>
  last: number
  active?: Promise<void>
  closing?: Promise<Result<boolean>>
}

function rejected(code: string): never {
  return deny('training.' + code)
}
function read<T>(schema: z.ZodType<T>, data: unknown): T {
  checkTree(data)
  const parsed = schema.safeParse(data)
  if (!parsed.success) rejected('shape')
  return freeze(parsed.data)
}
function terminal(p: TrainingPoint) {
  return p.reason !== 'initial' && p.reason !== 'decision'
}

/** Bind a transport-independent session registry to a manual environment pool.
 * All matches within a session use the same declared space. Masks are concatenated in seat order.
 */
export function trainingSessions(
  definition: TrainingSpace,
  policy: TrainingLimits,
  acquire: (session: string, slot: string) => TrainingLease,
): Result<TrainingSessions> {
  return attempt(() => {
    const spec = read(space, definition)
    const budget = read(limits, policy)
    const maskWidth = spec.seats.reduce((n, s) => n + s.actions.length, 0)
    const sessions = new Map<string, Session>()
    let used = 0

    function sessionFor(name: string) {
      const found = sessions.get(name)
      if (!found || found.closing) rejected('session')
      return found
    }

    function release(slots: Map<string, Slot>) {
      let failed = false
      for (const slot of slots.values()) {
        try {
          slot.lease.close()
        } catch {
          failed = true
        }
      }
      slots.clear()
      return !failed
    }

    function openSession(input: z.infer<typeof open>) {
      return attempt(() => {
        const request = read(open, input)
        if (!sameData(request.space, spec)) rejected('spec')
        if (request.slots.length > budget.maxRows || used + request.slots.length > budget.capacity)
          rejected('capacity')
        const session = 'training-' + globalThis.crypto.randomUUID()
        const slots = new Map<string, Slot>()
        used += request.slots.length
        try {
          for (const slot of request.slots) {
            const token = freeze({ slot, generation: 0, episode: 0, decision: 0 })
            slots.set(slot, { token, lease: acquire(session, slot) })
          }
        } catch {
          const clean = release(slots)
          used -= request.slots.length
          rejected(clean ? 'acquire' : 'release')
        }
        sessions.set(session, { slots, history: new Map(), last: 0 })
        return freeze({
          session,
          space: spec,
          tokens: Array.from(slots.values(), (s) => s.token),
          limits: budget,
        })
      })
    }

    async function drive(
      slot: Slot,
      row: Reset['rows'][number] | Step['rows'][number],
    ): Promise<TrainingRow> {
      const token = slot.token
      const refuse = (code: string): TrainingRow => ({
        status: 'rejected',
        token: row.token,
        code: 'training.' + code,
      })
      if (!sameData(token, row.token)) return refuse('stale')
      if (slot.uncertain) return refuse('isolated')
      const previous = slot.point
      const reset = 'seed' in row
      if (reset) {
        if (previous && !terminal(previous)) return refuse('active')
        if (token.generation === 0xffffffff) return refuse('limit')
      } else {
        if (!previous || terminal(previous)) return refuse('inactive')
        if (token.decision === 0xffffffff) return refuse('limit')
        let offset = 0
        for (const [i, seat] of spec.seats.entries()) {
          const action = row.actions[i]
          if (action >= seat.actions.length || !previous.mask[offset + action]) return refuse('action')
          offset += seat.actions.length
        }
      }
      try {
        const p = read(point, await (reset ? slot.lease.reset(row.seed) : slot.lease.step(row.actions)))
        if (
          p.observation.length !== spec.fields.length ||
          p.mask.length !== maskWidth ||
          (reset
            ? p.reason !== 'initial' || p.ticks !== 0 || p.reward !== 0 || p.atUs !== 0
            : p.reason === 'initial' || !p.ticks || p.atUs <= previous!.atUs)
        )
          rejected('result')
        slot.token = freeze(
          reset
            ? {
                slot: token.slot,
                generation: token.generation + 1,
                episode: token.episode + 1,
                decision: 0,
              }
            : { ...token, decision: token.decision + 1 },
        )
        slot.point = p
        return { token: slot.token, status: terminal(p) ? 'terminal' : 'ready', point: p }
      } catch {
        // The lease may already have committed. A transport retry must never repeat the action.
        slot.uncertain = true
        return { token, status: 'unknown', code: 'training.unknown' }
      }
    }

    async function batch(kind: Entry['kind'], raw: Reset | Step): Promise<Result<TrainingBatch>> {
      const checked = attempt(() => {
        const input =
          kind === 'reset'
            ? read(z.strictObject({ ...address, rows: z.array(resetRow) }), raw)
            : read(z.strictObject({ ...address, rows: z.array(stepRow) }), raw)
        const owner = sessionFor(input.session)
        const { session, request, rows } = input
        const old = owner.history.get(request)
        if (old) {
          if (old.kind !== kind || !sameData(old.input, input)) rejected('conflict')
          return { reply: old.reply }
        }
        if (request <= owner.last) rejected('expired')
        if (owner.active) rejected('busy')
        const valid =
          rows.length > 0 &&
          rows.length <= budget.maxRows &&
          unique(rows.map((r) => r.token.slot)) &&
          rows.every(
            (r) =>
              owner.slots.has(r.token.slot) &&
              (!('actions' in r) || r.actions.length === spec.seats.length),
          )
        const entry: Entry = {
          kind,
          input,
          reply: freeze<TrainingBatch>(
            valid
              ? { session, request, status: 'pending', rows: [] }
              : { session, request, status: 'rejected', code: 'training.shape', rows: [] },
          ),
        }
        owner.last = request
        owner.history.set(request, entry)
        if (owner.history.size > budget.history) owner.history.delete(owner.history.keys().next().value!)
        if (!valid) return { reply: entry.reply }
        // Reserve the ID and the whole batch before invoking a lease, including synchronous leases.
        const running = Promise.resolve().then(async () => {
          const results = await Promise.all(rows.map((r) => drive(owner.slots.get(r.token.slot)!, r)))
          entry.reply = freeze<TrainingBatch>({ session, request, status: 'completed', rows: results })
          owner.active = undefined
        })
        owner.active = running
        return { running, entry }
      })
      if (!checked.ok) return checked
      const state = checked.value
      if (state.reply) return ok(state.reply)
      await state.running
      return ok(state.entry.reply)
    }

    return Object.freeze<TrainingSessions>({
      openSession,
      resetBatch: (input) => batch('reset', input),
      stepBatch: (input) => batch('step', input),
      getResult: (input) =>
        attempt(() => {
          const { session, request } = read(z.strictObject(address), input)
          const owner = sessionFor(session)
          return (
            owner.history.get(request)?.reply ?? rejected(request <= owner.last ? 'expired' : 'missing')
          )
        }),
      closeSession(name) {
        const owner = sessions.get(name)
        if (!owner) return Promise.resolve(ok(false))
        return (owner.closing ??= Promise.resolve().then(async () => {
          await owner.active
          const size = owner.slots.size
          const clean = release(owner.slots)
          used -= size
          owner.history.clear()
          sessions.delete(name)
          return clean ? ok(true) : err(issue('training.release'))
        }))
      },
    })
  })
}
