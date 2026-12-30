import { z } from 'zod'
import { outputSchema } from '../composition/events.js'
import type { Plan } from '../declaration/compiler.js'
import { requestSchema, type Declaration, type Operation, type Request } from '../declaration/schema.js'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, err, issue, ok, resultSchema, type Result } from '../result.js'
import { runAsync, setPublicationGuard } from '../worlds/resident-session.js'
import {
  worldDriveSchema,
  type AsyncWorldSession,
  type WorldDrive,
  type WorldSessionOptions,
} from '../worlds/resident.js'
import type { WorldHandle, WorldOutput } from '../worlds/runtime.js'
import type { ResidentRoom, WorkerBudget } from './worker-protocol.js'
import type { RoomWorkers, WorkerRoom } from './workers.js'

export const worldControlSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('dispatch'), request: requestSchema }),
  z.strictObject({ kind: z.literal('drive'), input: worldDriveSchema }),
])
export type WorldControl =
  Readonly<{ kind: 'dispatch'; request: Request }> | Readonly<{ kind: 'drive'; input: WorldDrive }>

const address = z.strictObject({ id, generation: z.int().positive() })
const publication = z.strictObject({
  commit: z.int().nonnegative(),
  worlds: z.array(address),
  result: resultSchema(z.unknown()),
  outputs: z.array(
    z.strictObject({
      world: address,
      scene: z
        .strictObject({ world: address, id, scene: id, generation: z.int().positive() })
        .optional(),
      output: outputSchema,
    }),
  ),
})
export type WorldPublication = Readonly<{
  commit: number
  worlds: readonly WorldHandle[]
  result: Result<unknown>
  outputs: readonly WorldOutput[]
}>

const reject = (code: string) => err(issue('hosting.' + code, { kind: 'rejection' }))
const denied = () => reject('authority')

// Manual groups are bounded before touching the owner. Automatic clock attempts,
// routed input and output counts are checked again on the provisional state.
function steps(op: Operation): number {
  if ('operations' in op) return op.operations.reduce((n, child) => n + steps(child), 0)
  return op.op === 'world.step' ? op.count : 0
}

function pin(session: AsyncWorldSession, input: WorldDrive): WorldDrive {
  const owners = new Map(session.execution().owners.map(({ world }) => [world.id, world]))
  function resolve(h: WorldHandle) {
    const world = owners.get(h.id)
    if (!world || world.generation !== h.generation)
      throw new EngineFault(issue('world.stale', { kind: 'rejection', context: { id: h.id } }))
    return world
  }
  return {
    inputs: input.inputs,
    targets: input.targets.map(resolve),
    projection: { name: input.projection.name, targets: input.projection.targets.map(resolve) },
  }
}

/** Open a server-controlled declaration session inside an existing room worker.
 * Only the trusted factory selects the declaration and driver. Player operations
 * require the server's own authenticated adapter. No child pool is created. */
export async function openWorldRoom(
  source: Plan | Declaration,
  budget: WorkerBudget,
  options: Pick<WorldSessionOptions, 'driver' | 'limits' | 'resume'> = {},
): Promise<Result<ResidentRoom>> {
  let session: AsyncWorldSession | undefined
  try {
    const bounds = z
      .strictObject({
        maxSteps: z.int().positive(),
        pending: z.int().positive(),
        outputs: z.int().positive(),
      })
      .parse(budget)
    const outputs: WorldOutput[] = []
    const live = (session = await runAsync(source, {
      mode: 'serial',
      driver: options.driver,
      limits: options.limits,
      resume: options.resume,
      onPublished(batch) {
        for (const item of batch.outputs) outputs.push(item)
      },
    }))
    const stats = await live.dispatch({ verb: 'query', query: { kind: 'query', op: 'runtime.stats' } })
    if (!stats.ok) throw new EngineFault(stats.error)
    let pending = (stats.value as { inputs: number }).inputs
    const check = (attempts: number, queued: number, count: number) => {
      if (attempts > bounds.maxSteps || queued > bounds.pending || count > bounds.outputs)
        throw new EngineFault(reject('capacity').error)
    }
    check(0, pending, outputs.length)
    let candidate = pending
    setPublicationGuard(
      live,
      (batch) => {
        check(batch.steps, batch.pending, outputs.length + batch.outputs.length)
        candidate = batch.pending
      },
      bounds.maxSteps,
    )
    let active = false
    const room: ResidentRoom = {
      join: denied,
      exchange: denied,
      poll: denied,
      revoke: denied,
      pressure: () => ({ pending, outputs: outputs.length }),
      async control(input) {
        if (active) return reject('busy')
        active = true
        try {
          checkTree(input)
          const parsed = worldControlSchema.safeParse(input)
          if (!parsed.success) return reject('invalid')
          const cmd = parsed.data
          const count =
            cmd.kind === 'drive'
              ? cmd.input.targets.length
              : cmd.request.verb === 'execute'
                ? steps(cmd.request.operation)
                : 0
          check(count, pending, outputs.length)
          const before = live.execution().lastPublished
          const result =
            cmd.kind === 'drive'
              ? await live.drive(pin(live, cmd.input))
              : await live.dispatch(cmd.request)
          const { lastPublished: commit, owners } = live.execution()
          if (commit !== before) pending = candidate
          if (!result.ok && result.error.code === 'world.capacity') return reject('capacity')
          if (!result.ok && (commit === before || !outputs.length)) return result
          // An earlier successful stage may emit before a later stage fails.
          // Keep that command result and its committed effects together.
          return ok({
            commit,
            worlds: owners.map(({ world }) => world),
            result,
            outputs: outputs.splice(0),
          } satisfies WorldPublication)
        } catch (error) {
          return err(asIssue(error, 'runtime', 'hosting.invalid'))
        } finally {
          active = false
        }
      },
      async close() {
        try {
          await live.close()
          outputs.length = 0
          return ok(undefined)
        } catch (error) {
          return err(asIssue(error, 'runtime', 'hosting.worker'))
        }
      },
    }
    return ok(room)
  } catch (error) {
    if (session) await session.close()
    return err(asIssue(error, 'runtime', 'hosting.invalid'))
  }
}

/** Submit a world control and synchronously publish the reply only while its original address is current.
 * An ambiguous delivery is reported once and is never retried by the adapter. */
export async function publishWorldControl(
  supervisor: RoomWorkers,
  room: WorkerRoom,
  command: WorldControl,
  publish: (reply: WorldPublication) => void,
): Promise<Result<WorldPublication>> {
  const address = room.address
  if (!supervisor.current(address)) return reject('stale')
  const result = await room.control(command)
  if (!result.ok) return result
  const parsed = publication.safeParse(result.value)
  if (!parsed.success) return reject('invalid')
  const reply = freeze(parsed.data)
  if (!supervisor.current(address)) return reject('stale')
  try {
    publish(reply)
    return ok(reply)
  } catch (error) {
    return err(
      issue('hosting.delivery', {
        phase: 'effect',
        cause: asIssue(error),
        context: { committed: true, commit: reply.commit },
      }),
    )
  }
}
