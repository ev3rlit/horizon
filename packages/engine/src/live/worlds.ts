import * as runtime from '../declaration/index.js'
import * as world from '../declaration/world.js'
import * as clock from '../declaration/clock.js'
import { patchSchema } from '../declaration/schema.js'
import { component, entity, event, increment, when, multiply, payload } from '../composition/dsl.js'
import { EngineFault, issue, schemaIssue, type SourcePath } from '../result.js'
import type { WorldManager, WorldCommand } from '../worlds/index.js'
import type { LiveOwner, LiveParams } from './schema.js'

const commands = ['world.pause', 'world.resume', 'world.step', 'event.post', 'sequence', 'parallel']
function refuse(path: SourcePath, code = 'live.unsupported'): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path }))
}

/** Expose only generation-pinned controls and configuration of a managed session.
 * A host can restrict posted events independently of which operations clients can invoke. */
export function bindLiveWorlds(id: string, session: runtime.Session, events: readonly string[]) {
  const manager = runtime.manage(session)
  const allowed = new Set(events)
  let stateVersion = 0
  function dispatch(request: runtime.Request) {
    const result = manager.dispatch({ op: 'runtime', request })
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  }
  function observe() {
    const { revision, ir } = runtime.describe(session)
    return { revision, stateVersion, instances: ir.instances, worlds: runtime.observe(session).worlds }
  }
  function apply({ baseRevision, pins, patch, configure }: LiveParams) {
    const before = runtime.describe(session)
    if (baseRevision !== before.revision) refuse(['baseRevision'], 'live.stale')
    let change: runtime.Change
    if (configure) {
      if (patch || pins || configure.kind !== 'world.configure') refuse(['configure'])
      change = configure
    } else {
      const checked = patchSchema.safeParse({ baseRevision, patch })
      if (!checked.success) throw new EngineFault(schemaIssue(checked.error))
      const parsed = checked.data
      const targets = new Set(parsed.patch.map((p) => p.path.split('/')[2]))
      const generations = new Map(
        runtime.observe(session).worlds.map(({ handle }) => [handle.id, handle.generation]),
      )
      for (const instance of targets) {
        if (!pins || !Object.hasOwn(pins, instance) || pins[instance] !== generations.get(instance))
          refuse(['pins', instance], 'live.stale')
      }
      if (Object.keys(pins).some((name) => !targets.has(name))) refuse(['pins'])
      change = parsed
    }
    const { updated } = dispatch({ verb: 'apply', change }) as ReturnType<typeof runtime.apply>
    if (updated.length) stateVersion++
    return { stateVersion, changed: updated.map((key) => '/instances/' + key) }
  }
  function check(op: runtime.Operation, path: SourcePath) {
    if (!commands.includes(op.op)) refuse([...path, 'op'])
    if ('operations' in op) op.operations.forEach((part, i) => check(part, [...path, 'operations', i]))
    if (op.op === 'event.post' && !allowed.has(op.event)) refuse([...path, 'event'])
  }
  function execute({ operation }: LiveParams) {
    const parsed = runtime.operationSchema.safeParse(operation)
    if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, ['operation']))
    const op = parsed.data
    check(op, ['operation'])
    const value = dispatch({ verb: 'execute', operation: op })
    return { stateVersion: ++stateVersion, changed: ['/worlds'], value }
  }
  /** Supply the legacy world bridge with this exact manager. The host still authenticates
   * legacy commands independently and can publish successful mutations to Live subscribers. */
  function legacyManager(changed: () => void): WorldManager {
    return Object.freeze({
      ...manager,
      dispatch(data: unknown, origin?: Parameters<WorldManager['dispatch']>[1]) {
        const result = manager.dispatch(data, origin)
        if (result.ok) {
          const cmd = data as WorldCommand
          const read =
            cmd.op === 'runtime'
              ? ['query', 'observe'].includes(cmd.request.verb)
              : ['list', 'inspect', 'profile', 'graph', 'trace', 'requests', 'diff'].includes(cmd.op)
          if (!read) {
            stateVersion++
            changed()
          }
        }
        return result
      },
    })
  }
  return {
    kind: 'worlds',
    id,
    observe,
    apply,
    execute,
    legacyManager,
    get stateVersion() {
      return stateVersion
    },
    capabilities: { commands, events: [...allowed], edit: ['state', 'clock'] },
    query({ query }: LiveParams) {
      const parsed = runtime.querySchema.safeParse(query)
      if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, ['query']))
      return dispatch({ verb: 'query', query: parsed.data })
    },
    close: () => runtime.close(session),
  } satisfies LiveOwner & { legacyManager: typeof legacyManager; readonly stateVersion: number }
}

/** Start a managed damage example with independent desired and actual state. */
export function createLiveWorlds(id = 'worlds') {
  const arena = world.define(
    'arena',
    entity(
      'Hero',
      component('hp', 100),
      when(event('damage'), increment('hp', multiply(-1, payload()))),
    ),
  )
  return bindLiveWorlds(
    id,
    runtime.run(
      runtime.define(arena, world.instance('game', 'arena', clock.fixed(60), world.running())),
    ),
    ['damage'],
  )
}
