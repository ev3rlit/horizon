import { z } from 'zod'
import { eventValueSchema } from '../composition/schema.js'
import { changesSchema } from '../context/index.js'
import { freeze, walkData } from '../declarations.js'
import { id } from '../identifier.js'
import { requestSchema, type Request } from '../declaration/schema.js'
import { attempt, EngineFault, issue, type EngineIssue, type Result } from '../result.js'
import { diffWorlds } from './diff.js'
import { reject, type WorldHandle } from './instance.js'
import { worldReplaySchema } from './replay.js'
import type { WorldInspection, WorldRuntime } from './runtime.js'
import { budgetSchema } from './scheduler.js'
import { worldSnapshotSchema, type WorldSnapshot } from './snapshot.js'

export const worldAddressSchema = z.strictObject({ id, generation: z.int().positive() })
const target = worldAddressSchema
const snapshot: z.ZodType<WorldSnapshot> = worldSnapshotSchema
const source = z.union([id, target, snapshot])
const route = { route: id, from: target, to: target }
export const worldCommandSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('runtime'), request: requestSchema }),
  z.strictObject({ op: z.literal('create'), id, definition: id, seed: z.uint32().optional() }),
  z.strictObject({
    op: z.enum([
      'start',
      'pause',
      'resume',
      'reset',
      'stop',
      'dispose',
      'inspect',
      'profile',
      'trace',
      'graph',
      'requests',
    ]),
    target,
  }),
  z.strictObject({ op: z.literal('step'), target, count: z.int().min(1).max(1000000).optional() }),
  z.strictObject({
    op: z.literal('advance'),
    seconds: z.number().nonnegative(),
    source: z.enum(['virtual', 'realtime']).optional(),
    limits: budgetSchema.optional(),
  }),
  z.strictObject({
    op: z.literal('post'),
    target,
    event: id,
    value: eventValueSchema.optional(),
    entity: id.optional(),
  }),
  z.strictObject({ op: z.literal('context'), target: target.optional(), changes: changesSchema }),
  z.strictObject({ op: z.literal('connect'), ...route }),
  z.strictObject({ op: z.literal('disconnect'), ...route }),
  z.strictObject({ op: z.literal('snapshot'), target, slot: id.optional() }),
  z.strictObject({ op: z.literal('forget'), slot: id }),
  z.strictObject({ op: z.literal('fork'), source, id }),
  z.strictObject({ op: z.literal('restore'), source, id, replace: target.optional() }),
  z.strictObject({ op: z.literal('replay'), source, replay: worldReplaySchema }),
  z.strictObject({
    op: z.literal('diff'),
    before: source,
    after: source,
    limit: z.int().positive().optional(),
  }),
])
export type WorldCommand = z.infer<typeof worldCommandSchema>
export type WorldClient = 'host' | 'editor' | 'cli' | 'game'
export type WorldAction = Readonly<{
  sequence: number
  source: WorldClient
  op: WorldCommand['op'] | 'invalid'
  target?: WorldHandle
  result?: Pick<WorldInspection, 'handle' | 'time' | 'steps' | 'status' | 'pending'>
  error?: EngineIssue
}>
export function readWorldCommand(data: unknown): WorldCommand {
  walkData(data, {
    depth: 90,
    nodes: 8500000,
    table: (path) => path.at(-2) === 'game' && path.at(-1) === 'entities',
  })
  return worldCommandSchema.parse(data)
}

function fail(code: string, name: string): never {
  throw new EngineFault(
    issue('world.' + code, { kind: 'rejection', context: { id: name, committed: false } }),
  )
}

/** A single control surface for in-process clients and transport adapters.
 * The adapter authenticates a session. Only this boundary can resolve wire
 * addresses into local capabilities. It never selects an implicit world. */
export function manageWorlds<T>(live: WorldRuntime<T>) {
  return createManager(live)
}

type DeclarationControl = {
  slots: Map<string, WorldSnapshot>
  describe(): {
    revision: number
    instances: Record<string, { generation: number; state: 'running' | 'paused' }>
  }
  dispatch(request: Request): Result<unknown>
}
// A declaration session and legacy command clients share checkpoint ownership.
// The standalone WorldRuntime adapter has no permission to apply declarations.
export function createManager<T>(live: WorldRuntime<T>, control?: DeclarationControl) {
  const slots = control?.slots ?? new Map<string, WorldSnapshot>()
  const history: WorldAction[] = []
  let sequence = 0
  const catalog = live.catalog()
  const keys = live.contextKeys()
  function resolve(address: WorldHandle) {
    return (
      live.list().find((h) => h.id === address.id && h.generation === address.generation) ??
      reject('stale', address)
    )
  }
  function read(input: z.output<typeof source>) {
    if (typeof input === 'string') return slots.get(input) ?? fail('slot', input)
    return 'kind' in input ? input : live.snapshot(resolve(input))
  }
  function contexts(handle?: WorldHandle) {
    return keys.map((key) => {
      const { provider, value, path } = live.inspectContext(key, handle)
      return { key, value, provider, path }
    })
  }
  function frame() {
    const worlds = live.list().map((handle) => ({
      ...live.inspect(handle),
      profile: live.profile(handle),
      trace: live.trace(handle).slice(-12),
      contexts: contexts(handle),
    }))
    return freeze({
      worlds,
      ...(control && { declaration: control.describe() }),
      catalog,
      contexts: contexts(),
      history: history.slice(),
      connections: live.connections(),
      slots: [...slots].map(([id, saved]) => ({
        id,
        definition: saved.definition,
        tick: saved.simulation.tick,
      })),
      diagnostics: live.diagnostics().slice(-12),
      stats: live.stats(),
    })
  }
  function execute(command: WorldCommand) {
    switch (command.op) {
      case 'list':
        return frame()
      case 'runtime': {
        if (!control) fail('unavailable', 'runtime')
        const result = control.dispatch(command.request)
        if (!result.ok) throw new EngineFault(result.error)
        return result.value
      }
      case 'create':
        return live.inspect(live.instantiate(command.definition, command.id, command.seed))
      case 'advance':
        return live.advance(command.seconds, command.source, command.limits)
      case 'context':
        return live.applyContext(command.changes, command.target ? resolve(command.target) : undefined)
      case 'connect':
        return live.connect(command.route, resolve(command.from), resolve(command.to))
      case 'disconnect': {
        const from = resolve(command.from),
          to = resolve(command.to)
        const edge = live
          .connections()
          .find((c) => c.route === command.route && c.from === from && c.to === to)
        if (!edge) fail('connection', command.route)
        live.disconnect(edge)
        return edge
      }
      case 'snapshot': {
        const saved = live.snapshot(resolve(command.target))
        if (command.slot) {
          if (slots.size >= 64 && !slots.has(command.slot)) fail('slotLimit', command.slot)
          slots.set(command.slot, saved)
        }
        return saved
      }
      case 'forget':
        return slots.delete(command.slot) || fail('slot', command.slot)
      case 'restore':
        return live.inspect(
          live.restore(
            read(command.source),
            command.id,
            command.replace ? resolve(command.replace) : undefined,
          ),
        )
      case 'fork':
        return live.inspect(live.fork(read(command.source), command.id))
      case 'diff':
        return diffWorlds(read(command.before), read(command.after), command.limit)
      case 'replay':
        return live.replay(read(command.source), command.replay)
    }
    const h = resolve(command.target)
    switch (command.op) {
      case 'inspect':
        return live.inspect(h)
      case 'profile':
        return live.profile(h)
      case 'graph':
        return live.graph(h)
      case 'trace':
        return live.trace(h)
      case 'requests':
        return live.requests(h)
      case 'reset':
        return live.inspect(live.reset(h))
      case 'dispose':
        live.dispose(h)
        return h
      case 'post':
        live.post(
          h,
          command.event,
          command.value,
          command.entity ? live.entity(h, command.entity) : undefined,
        )
        break
      case 'step':
        live.step(h, command.count)
        break
      default:
        live[command.op](h)
    }
    return live.inspect(h)
  }
  function positionOf(value: unknown): WorldAction['result'] {
    if (
      !value ||
      typeof value !== 'object' ||
      !('handle' in value) ||
      !('steps' in value) ||
      !('time' in value) ||
      !('status' in value) ||
      !('pending' in value)
    )
      return
    // Only the runtime supplies a result. The five properties distinguish a
    // world inspection from a command handle, a revision or a query frame.
    const { handle, time, steps, status, pending } = value as WorldInspection
    return { handle, time, steps, status, pending }
  }
  function dispatch(data: unknown, source: WorldClient = 'host'): Result<unknown> {
    let cmd: WorldCommand | undefined
    const result = attempt(
      () => {
        cmd = readWorldCommand(data)
        return freeze(execute(cmd))
      },
      'runtime',
      'world.command',
    )
    // Inspections must not push a failed mutation out of the history when
    // a dashboard polls for a new frame.
    if (
      result.ok &&
      cmd &&
      (['list', 'inspect', 'profile', 'trace', 'graph', 'requests'].includes(cmd.op) ||
        (cmd.op === 'runtime' && ['query', 'observe'].includes(cmd.request.verb)))
    )
      return result
    // Keep only the committed position of an inspection result. A later
    // frame may have advanced, removed, or replaced the addressed instance.
    const position = result.ok ? positionOf(result.value) : undefined
    const target =
      cmd &&
      ('target' in cmd
        ? cmd.target
        : 'from' in cmd
          ? cmd.from
          : cmd.op === 'restore'
            ? cmd.replace
            : undefined)
    const addressed = target ?? position?.handle
    if (history.length === 64) history.shift()
    history.push(
      freeze({
        sequence: ++sequence,
        source,
        op: cmd?.op ?? 'invalid',
        ...(addressed && { target: addressed }),
        ...(position && { result: position }),
        ...(!result.ok && { error: result.error }),
      }),
    )
    return result
  }
  // The host can use the same frozen checkpoint as the command clients.
  // Never keep a second copy alive after another client forgets the slot.
  return Object.freeze({ frame, dispatch, saved: (slot: string) => slots.get(slot) })
}
export type WorldManager = ReturnType<typeof manageWorlds>
export type WorldFrame = ReturnType<WorldManager['frame']>
