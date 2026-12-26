import { z } from 'zod'
import { freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { entrySchema, type SaveStore } from '../persistence/store.js'
import { asIssue, err, ok, type Result } from '../result.js'
import { deny, take } from './execution-port.js'

export type StoreOptions = {
  store: SaveStore
  mode: 'create' | 'resume'
  slot?: string
}

// Only the process that still owns the stored revision may publish. There
// is no automatic retry, including when the adapter lost a successful reply.
export async function claim<T extends object>(
  roomId: string,
  options: StoreOptions,
  kind: string,
  contract: unknown,
  prepare: (raw: unknown, term: number, revision: number) => T,
  release: () => void,
) {
  const { store, mode, slot = roomId } = options
  if (
    !id.safeParse(slot).success ||
    !store?.read ||
    !store.write ||
    (mode !== 'create' && mode !== 'resume')
  )
    deny('invalid')
  const key = 'hosting/rooms/' + slot
  const schema = z.strictObject({
    kind: z.literal(kind),
    version: z.literal(1),
    slot: z.literal(slot),
    roomId: z.literal(roomId),
    contract: z.unknown(),
    revision: z.int().positive(),
    ownerTerm: z.int().positive(),
    state: z.unknown(),
  })
  const read = async () => entrySchema.nullable().parse(take(await store.read(key)))
  const previous = mode === 'resume' ? await read() : null
  if (mode === 'resume' && !previous) deny('missing')
  let revision = previous?.revision ?? 0
  let prior
  if (previous) {
    const parsed = schema.safeParse(JSON.parse(previous.text))
    if (
      !parsed.success ||
      parsed.data.revision !== revision ||
      parsed.data.ownerTerm > revision ||
      JSON.stringify(parsed.data.contract) !== JSON.stringify(contract)
    )
      deny('incompatible')
    prior = parsed.data
  }
  const ownerTerm = (prior?.ownerTerm ?? 0) + 1
  if (prior && !prior.state) deny('incompatible')
  let state = prepare(prior?.state, ownerTerm, revision)
  let closed = false,
    tail: Promise<unknown> = Promise.resolve()
  let serialized = ''
  function close() {
    if (!closed) {
      closed = true
      release()
    }
  }
  async function current() {
    if (closed) deny('closed')
    try {
      const entry = await read()
      if (entry?.revision !== revision || entry.text !== serialized) deny('stale')
    } catch (e) {
      close()
      throw e
    }
  }
  async function write(next: T) {
    if (closed) deny('closed')
    const target = revision + 1
    if (!Number.isSafeInteger(target)) deny('capacity')
    const text = JSON.stringify({
      kind,
      version: 1,
      slot,
      roomId,
      ownerTerm,
      revision: target,
      contract,
      state: next,
    })
    try {
      const actual = take(await store.write(key, revision, text))
      if (actual !== target) deny('storage')
    } catch (e) {
      // A conflict fences this writer, even when its own candidate definitely
      // did not commit. An ambiguous result also requires a fresh takeover.
      const problem = asIssue(e)
      if (problem.code === 'save.conflict' || problem.context.committed !== false) close()
      throw e
    }
    serialized = text
    revision = target
    state = next
  }
  await write(state)
  function queue<R>(work: () => R | Promise<R>): Promise<R> {
    const pending = tail.then(work)
    tail = pending.catch(() => {})
    return pending
  }
  function run<R>(work: () => R | Promise<R>): Promise<Result<R>> {
    return queue(async () => {
      try {
        await current()
        const result = await work()
        await current()
        return ok(result)
      } catch (e) {
        return err(asIssue(e, 'runtime', 'hosting.invalid'))
      }
    })
  }
  return {
    slot,
    ownerTerm,
    invalidate: close,
    run,
    write,
    current,
    get state() {
      return state
    },
    get revision() {
      return revision
    },
    close: () =>
      queue(() => {
        close()
        return ok(undefined)
      }),
  }
}

// Parse caller-owned data before entering the asynchronous queue.
export function detached<T, R>(
  read: () => T,
  action: (arg: T) => Promise<Result<R>>,
): Promise<Result<R>> {
  try {
    return action(freeze(read()))
  } catch (e) {
    return Promise.resolve(err(asIssue(e, 'runtime', 'hosting.invalid')))
  }
}
