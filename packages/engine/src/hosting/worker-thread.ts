import { parentPort, workerData } from 'node:worker_threads'
import type { Result } from '../result.js'
import type {
  ResidentRoom,
  WorkerAddress,
  WorkerRoomFactory,
  Work,
  Reply,
  Startup,
} from './worker-protocol.js'

// In a source checkout Node can strip types from the entrypoint before the inherited
// loader is installed. Register before resolving the engine's relative .js imports.
if (import.meta.url.endsWith('.ts')) (await import('tsx/esm/api')).register()
const { err, issue, ok, asIssue } = await import('../result.js')
const { module: factoryUrl, budget }: Startup = workerData
const { openWorkerRoom }: { openWorkerRoom: WorkerRoomFactory } = await import(factoryUrl)
const port = parentPort!
const rooms = new Map<
  string,
  {
    address: WorkerAddress
    resident: ResidentRoom
    now: number
    last: number
  }
>()

async function run({ address, request, atUs, op }: Work): Promise<Result<unknown>> {
  const { roomId } = address
  const entry = rooms.get(roomId)
  if (op.kind === 'open') {
    if (entry || request !== 1) return err(issue('hosting.owner'))
    const time = { now: atUs }
    const opened = await openWorkerRoom(op.assignment, {
      nowUs: () => time.now,
      budget: Object.freeze(budget),
    })
    if (!opened.ok) return opened
    rooms.set(roomId, Object.assign(time, { address, resident: opened.value, last: request }))
    return ok(undefined)
  }
  if (
    !entry ||
    entry.address.ownerTerm !== address.ownerTerm ||
    entry.address.generation !== address.generation ||
    entry.address.worker !== address.worker ||
    request !== entry.last + 1
  )
    return err(issue('hosting.stale'))
  entry.now = atUs
  entry.last = request
  const room = entry.resident
  switch (op.kind) {
    case 'join':
      return room.join(op.seat, op.peer, op.participantId)
    case 'poll':
      return room.poll(op.seat, op.peer, op.after)
    case 'revoke':
      return room.revoke(op.seat)
    case 'detach':
      await room.detach?.(op.seat)
      return ok(undefined)
    case 'control':
      return room.control(op.input, budget)
    case 'close': {
      const result = await room.close()
      if (result.ok) rooms.delete(roomId)
      return result
    }
    case 'exchange': {
      if (!op.input) return err(issue('hosting.invalid'))
      if (op.input.kind !== 'lookup') {
        const { pending, outputs } = await room.pressure()
        if (
          !Number.isSafeInteger(pending) ||
          pending < 0 ||
          !Number.isSafeInteger(outputs) ||
          outputs < 0
        )
          return err(issue('hosting.invalid'))
        if (pending >= budget.pending || outputs >= budget.outputs)
          return err(issue('hosting.capacity', { kind: 'rejection' }))
      }
      return room.exchange(op.seat, op.input)
    }
  }
}

// The supervisor sends at most one request per room until its reply. Other
// rooms can progress while an asynchronous store is waiting for an acknowledgement.
port.on('message', async (work: Work) => {
  let result: Result<unknown>
  try {
    result = await run(work)
  } catch (error) {
    result = err(asIssue(error, 'effect', 'hosting.worker'))
  }
  port.postMessage({ address: work.address, request: work.request, result } satisfies Reply)
})
