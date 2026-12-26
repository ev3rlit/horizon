import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, err, ok, type Result } from '../result.js'
import { claim, detached, type StoreOptions } from './claim.js'
import { bindController, type Entry, type Reply } from './execution.js'
import {
  count,
  deny,
  only,
  original,
  take,
  validate,
  type Inspection,
  type Owner,
  type Plan,
  type Program,
  type Request,
  type Room,
} from './execution-port.js'
import { reserveRoom } from './reservation.js'

type Saved = {
  tick: number
  at: number
  stopped: boolean
  execution: { scope: { id: string; generation: number } }
}
type Restorable<P extends Plan, U extends Program, S extends Saved> = {
  openExecutionWorld(plan: P, program: U, saved?: S): Result<Owner & { snapshot(): Result<S> }>
}
type Options = StoreOptions & { contract: string; history: number }
type AsyncResult<T> = Promise<Result<T>>
const instant = z.strictObject({
  tick: count.positive(),
  at: count,
  outputs: z.array(z.strictObject({ port: z.string(), revision: count })),
})
const point = { id: count.positive(), tick: count, at: count }
const status = z.union([
  z.strictObject({ ...point, status: z.literal('pending') }),
  z.strictObject({ ...point, status: z.enum(['completed', 'stopped']), commits: z.array(instant) }),
])
const row = z.strictObject({
  request: z.unknown().transform((v) => original(v as Request)),
  seq: count.positive(),
  commits: z.array(instant),
  reply: status,
})
const emission = z.strictObject({
  slot: id,
  revision: count.positive(),
  index: count,
  at: count,
  port: z.string(),
  outputRevision: count,
})
type Emission = Readonly<z.infer<typeof emission>>
type State<S> = { world: S; entries: Entry[]; outbox: Emission[]; halted: boolean }
export interface DurableExecutionHost {
  /** Store the original request before allowing the first instant to commit. */
  submit(request: Request, maxTurns?: number): AsyncResult<Reply>
  /** Continue the current request only, saving each complete instant. */
  resume(requestId: number, maxTurns?: number): AsyncResult<Reply>
  /** Recover a retained response without invoking the execution plan. */
  lookup(request: Request): AsyncResult<Reply>
  /** Inspect the last published state and the keys awaiting delivery. */
  inspect(): AsyncResult<Inspection & { revision: number; outbox: readonly Emission[] }>
  /** Acknowledge only complete revisions after the receiver durably accepts each unique key. */
  flush(receive: (event: Emission, ownerTerm: number) => void | Promise<void>): AsyncResult<number>
  /** Dispose the controller and its private owner after all pending writes. */
  close(): AsyncResult<void>
}

function restore<S extends Saved>(
  raw: unknown,
  slot: string,
  revision: number,
  history: number,
): State<S> {
  checkTree(raw)
  const parsed = z
    .strictObject({
      world: z.custom<S>((v) => !!v && typeof v === 'object'),
      entries: z.array(row).max(history + 1),
      outbox: z.array(emission),
      halted: z.literal(false),
    })
    .safeParse(raw)
  if (!parsed.success) deny('incompatible')
  const state = parsed.data
  const { world, entries } = state
  const last = entries.at(-1)
  if ((last?.reply.tick ?? 0) !== world.tick || (last?.reply.at ?? 0) !== world.at) deny('incompatible')
  for (const [i, e] of entries.entries()) {
    const { reply, request: q, commits } = e
    if (
      e.seq !== q.id ||
      reply.id !== q.id ||
      (i && e.seq !== entries[i - 1].seq + 1) ||
      reply.at > q.through ||
      reply.tick > world.tick ||
      (reply.status === 'pending' ? e !== last : !sameData(commits, reply.commits))
    )
      deny('incompatible')
    for (const [k, c] of commits.entries()) {
      if (
        c.tick !== reply.tick - commits.length + k + 1 ||
        c.at > reply.at ||
        (k && commits[k - 1].at >= c.at)
      )
        deny('incompatible')
    }
  }
  for (const [i, o] of state.outbox.entries()) {
    const prev = state.outbox[i - 1]
    if (
      o.slot !== slot ||
      o.at > world.at ||
      (prev && (prev.at > o.at || (prev.revision === o.revision && prev.at !== o.at))) ||
      o.revision > revision ||
      (prev && o.revision < prev.revision) ||
      o.index !== (prev?.revision === o.revision ? prev.index + 1 : 0)
    )
      deny('incompatible')
  }
  // Acknowledgement removes whole commits from the front. Compare the
  // overlapping suffix only: unacknowledged deliveries can outlive their replies.
  let pending = state.outbox.length
  for (let i = entries.length - 1; i >= 0 && pending; i--) {
    const { commits } = entries[i]
    for (let k = commits.length - 1; k >= 0 && pending; k--) {
      const { at, outputs } = commits[k]
      for (let j = outputs.length - 1; j >= 0; j--) {
        const saved = state.outbox[--pending]
        if (
          !saved ||
          saved.at !== at ||
          saved.index !== j ||
          saved.port !== outputs[j].port ||
          saved.outputRevision !== outputs[j].revision
        )
          deny('incompatible')
      }
    }
  }
  if (pending && (!entries.length || entries[0].seq === 1)) deny('incompatible')
  return state
}

/** Claim a manual Execution slot with a versioned application contract and a saveable pure program.
 * The factory must create a private owner without live subscribers. Automatic groups cannot resume this slot.
 */
export async function openDurableExecution<P extends Plan, U extends Program, S extends Saved>(
  runtime: Restorable<NoInfer<P>, NoInfer<U>, S>,
  room: Room<P, U>,
  options: Options,
): AsyncResult<DurableExecutionHost> {
  let cleanup: (() => void) | undefined
  try {
    only(room, ['plan', 'program', 'clock'])
    validate(room)
    const { plan, clock, program } = room
    const { id: roomId, generation } = program.scope
    const { slot = roomId, history, contract } = options
    if (
      !id.safeParse(contract).success ||
      !count.positive().safeParse(history).success ||
      !('schema' in program) ||
      !program.schema
    )
      deny('unsupported')
    const lease = reserveRoom(roomId)
    let owner: Owner & { snapshot(): Result<S> }
    let machine: ReturnType<typeof bindController>
    cleanup = () => {
      try {
        owner?.dispose()
      } finally {
        lease.release()
      }
    }
    const log = await claim<State<S>>(
      roomId,
      options,
      'everlight.hosted-execution',
      { contract, history, clock, document: plan.document },
      (raw, term, version) => {
        const prior = raw === undefined ? undefined : restore<S>(raw, slot, version, history)
        const saved = prior?.world
        const scope = {
          id: roomId,
          generation: saved ? saved.execution.scope.generation + 1 : generation,
        }
        if (saved && saved.execution.scope.id !== roomId) deny('incompatible')
        owner = take(runtime.openExecutionWorld(plan, { ...program, scope }, saved))
        const world = take(owner.snapshot())
        if (!sameData(world.execution.scope, scope)) deny('unsupported')
        machine = bindController(
          owner,
          clock,
          history,
          { ownerTerm: term, release: lease.release },
          structuredClone(prior?.entries ?? []),
        )
        return { world, entries: prior?.entries ?? [], outbox: prior?.outbox ?? [], halted: false }
      },
      cleanup,
    )
    const { controller } = machine!
    async function persist(reply: Reply) {
      const halted = reply.status === 'failed' || reply.status === 'unknown'
      try {
        const entries = machine.entries()
        const world = halted ? log.state.world : take(owner.snapshot())
        const outbox = [...log.state.outbox]
        const last = entries.at(-1)?.commits.at(-1)
        if (last && last.tick > log.state.world.tick) {
          for (const [index, o] of last.outputs.entries())
            outbox.push({
              slot,
              revision: log.revision + 1,
              index,
              at: last.at,
              port: o.port,
              outputRevision: o.revision,
            })
        }
        await log.write({ world, entries, outbox, halted })
      } catch (e) {
        // Even a confirmed failed save invalidates this advanced private owner.
        log.invalidate()
        throw e
      }
      return reply
    }
    async function run(reply: Reply, limit: number) {
      while (reply.status === 'pending' && limit-- > 0) {
        reply = await persist(take(controller.resume(reply.id, 1)))
      }
      return reply
    }
    const api: DurableExecutionHost = {
      submit: (input, limit = Number.MAX_SAFE_INTEGER) =>
        detached(
          () => original(input),
          (q) =>
            log.run(async () => {
              count.parse(limit)
              const old = controller.lookup(q)
              if (old.ok) return old.value
              if (old.error.code !== 'hosting.order') return take<Reply>(old)
              const first = await persist(take(controller.submit(q, 0)))
              return run(first, limit)
            }),
        ),
      resume: (id, limit = Number.MAX_SAFE_INTEGER) =>
        log.run(async () => {
          count.parse(limit)
          const e = log.state.entries.find((e) => e.request.id === id)
          if (!e) deny(id <= (log.state.entries.at(-1)?.seq ?? 0) ? 'expired' : 'order')
          return run(take(controller.lookup(e.request)), limit)
        }),
      lookup: (input) =>
        detached(
          () => original(input),
          (q) => log.run(() => take(controller.lookup(q))),
        ),
      inspect: () =>
        log.run(() =>
          freeze({
            ...take(controller.inspect()),
            revision: log.revision,
            outbox: structuredClone(log.state.outbox),
          }),
        ),
      flush: (receive) =>
        log.run(async () => {
          let sent = 0
          while (log.state.outbox.length) {
            const first = log.state.outbox[0]
            const group = log.state.outbox.filter((e) => e.revision === first.revision)
            for (const output of group) {
              await log.current()
              await receive(freeze({ ...output }), log.ownerTerm)
              sent++
            }
            await log.write({ ...log.state, outbox: log.state.outbox.slice(group.length) })
          }
          return sent
        }),
      close: log.close,
    }
    return ok(Object.freeze(api))
  } catch (e) {
    cleanup?.()
    return err(asIssue(e, 'runtime', 'hosting.invalid'))
  }
}
