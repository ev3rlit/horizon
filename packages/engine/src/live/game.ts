import { z } from 'zod'
import {
  atRevision,
  replaceFunction,
  functions,
  lambda,
  partial,
  invoke,
  game,
  compileGame,
  component,
  entity,
  event,
  when,
  increment,
  payload,
  multiply,
  derive,
  ref,
  set,
  emit,
  type Ref,
  type Game,
  type FunctionDefinition,
  type Simulation,
  type SimulationOptions,
} from '../composition/index.js'
import { descend, sameData } from '../declarations.js'
import { EngineFault, issue, schemaIssue, type SourcePath } from '../result.js'
import type { LiveOwner, LiveParams } from './schema.js'

type Table = NonNullable<Game['functions']>
type Limits = { min: number; max: number; integer?: boolean }
/** Capabilities are selected by the host, never by a patch. Each state write is an existing event. */
export type LiveGamePolicy<Reading extends Record<string, unknown> = Record<string, unknown>> = {
  events: Record<string, Limits>
  states: Record<string, Limits & { target: Ref }>
  functions: readonly string[]
  observe: (run: Simulation) => Reading
}

const operation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('state'), id: z.string(), expected: z.number(), value: z.number() }),
  z.strictObject({ kind: z.literal('event'), id: z.string(), value: z.number() }),
  z.strictObject({ kind: z.literal('advance'), tick: z.int().nonnegative() }),
])
const edit = z
  .array(
    z.strictObject({
      op: z.enum(['test', 'replace']),
      path: z.string().regex(/^\/functions\/[A-Za-z][\w-]{0,63}\/(body|bound\/[A-Za-z][\w-]{0,63})$/),
      value: z.json(),
    }),
  )
  .min(1)
  .max(4096)

function reject(
  path: SourcePath,
  code = 'live.unsupported',
  context: Record<string, string | number> = {},
): never {
  throw new EngineFault(issue(code, { kind: 'rejection', path, context }))
}

// Trace authored calls upwards, retaining the path of each use, including
// calls in functions via their original name rather than identical expansions.
function callers(source: Game, names: readonly string[]) {
  const uses = new Map<string, SourcePath[]>()
  function scan(input: unknown, path: SourcePath) {
    if (!input || typeof input !== 'object') return
    if (Array.isArray(input)) return input.forEach((v, i) => scan(v, [...path, i]))
    if (
      'kind' in input &&
      input.kind === 'invoke' &&
      'function' in input &&
      typeof input.function === 'string'
    ) {
      const sites = uses.get(input.function) ?? []
      sites.push(path)
      uses.set(input.function, sites)
    }
    for (const [key, item] of Object.entries(input)) {
      if (!['values', 'options', 'catalog', 'processors', 'default', 'fields'].includes(key))
        scan(item, [...path, key])
    }
  }
  scan(source, [])
  const affected = new Set(names),
    sites: SourcePath[] = []
  for (const name of affected) {
    for (const path of uses.get(name) ?? []) {
      if (path[0] === 'functions') affected.add(String(path[1]))
      else sites.push(path)
    }
  }
  return { functions: [...affected], callers: sites }
}

function patchFunctions(source: Table, patch: unknown, allowed: Set<string>) {
  const next = { ...source },
    paths = new Set<string>()
  const parsed = edit.safeParse(patch)
  if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, ['patch']))
  for (const [i, change] of parsed.data.entries()) {
    const { path, op, value } = change
    const [, , name, key, param] = path.split('/')
    if (!allowed.has(name) || !Object.hasOwn(next, name)) reject(['patch', i, 'path'])
    const fn = next[name]
    if (key === 'bound' && !Object.hasOwn(fn.bound ?? {}, param)) reject(['patch', i, 'path'])
    const previous = key === 'bound' ? fn.bound![param] : fn.body
    if (op === 'test') {
      if (!sameData(previous, value)) reject(['patch', i, 'value'], 'live.conflict')
      continue
    }
    // Full definitions are parsed by the structural edit schema once all
    // conditions have been evaluated in their original order.
    next[name] = (
      key === 'bound' ? { ...fn, bound: { ...fn.bound, [param]: value } } : { ...fn, body: value }
    ) as FunctionDefinition
    paths.add(path)
  }
  return {
    next,
    paths: [...paths].filter((path) => {
      const parts = path.split('/').slice(2)
      return !sameData(descend(source, parts), descend(next, parts))
    }),
  }
}

/** Attach controls to a running simulation. The caller must serialize commands at a stable tick boundary.
 * Closing this owner disposes its simulation. */
export function bindLiveGame<Reading extends Record<string, unknown>>(
  id: string,
  run: Simulation,
  policy: LiveGamePolicy<Reading>,
) {
  const allowed = new Set(policy.functions)
  for (const name of Object.keys(policy.states))
    if (Object.hasOwn(policy.events, name)) reject(['states', name], 'live.conflict')
  const history: { before: Table; after: Table; paths: string[] }[] = []
  let index = 0,
    stateVersion = 0
  const revision = () => run.generation - 1
  const observe = () => ({ ...policy.observe(run), revision: revision(), tick: run.tick, stateVersion })
  function apply(params: LiveParams) {
    const { patch, baseRevision, history: move } = params
    if (baseRevision !== revision()) reject(['baseRevision'], 'live.stale', { current: revision() })
    const table = run.ir.functions
    if (!table || !allowed.size || params.pins || (move && patch)) reject(['patch'])
    const pending = move === 'undo' ? history[index - 1] : history[index]
    const candidate = () => {
      if (move === undefined) return patchFunctions(table, patch, allowed)
      if (!pending || (move !== 'undo' && move !== 'redo')) reject(['history'], 'live.history')
      const undo = move === 'undo'
      if (!sameData(table, undo ? pending.after : pending.before)) reject(['history'], 'live.stale')
      return { next: undo ? pending.before : pending.after, paths: pending.paths }
    }
    const { next, paths } = candidate()
    if (!paths.length) return { ...observe(), changed: [] }
    const names = [...new Set(paths.map((path) => path.split('/')[2]))]
    // Report the new observation version even to listeners called by edit's
    // post-commit flush. Roll back this reservation if candidate validation fails.
    stateVersion++
    const result = run.edit(
      atRevision(baseRevision + 1),
      names.map((name) => replaceFunction(name, next[name])),
    )
    if (!result.ok && result.error.context.committed !== true) {
      stateVersion--
      throw new EngineFault(result.error)
    }
    if (move) index += move === 'undo' ? -1 : 1
    else {
      history.splice(index, history.length - index, { before: table, after: run.ir.functions!, paths })
      if (history.length > 256) history.shift()
      index = history.length
    }
    return {
      ...observe(),
      changed: [...paths],
      ...callers(run.ir, names),
      ...(!result.ok && { diagnostic: result.error }),
    }
  }
  function execute({ operation: input, changeId }: LiveParams) {
    const parsed = operation.safeParse(input)
    if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, ['operation']))
    const cmd = parsed.data
    if (cmd.kind === 'advance') {
      const before = run.tick
      run.advanceToTick(cmd.tick)
      if (run.tick !== before) stateVersion++
      return { ...observe(), changed: before === run.tick ? [] : ['/tick'] }
    }
    const access = cmd.kind === 'state' ? policy.states : policy.events
    if (!Object.hasOwn(access, cmd.id)) reject(['operation', 'id'])
    const { min, max, integer } = access[cmd.id]
    if (cmd.value < min || cmd.value > max || (integer && !Number.isInteger(cmd.value)))
      reject(['operation', 'value'], 'live.range', { min, max })
    if (cmd.kind === 'state') {
      const current = run.read(policy.states[cmd.id].target)
      if (cmd.expected !== current) reject(['operation', 'expected'], 'live.stale', { current })
    }
    const result = run.trySend(cmd.id, cmd.value)
    if (!result.ok && result.error.context.committed !== true) throw new EngineFault(result.error)
    stateVersion++
    return {
      ...observe(),
      changed: ['/events/' + cmd.id],
      ...(result.ok
        ? {
            effects: result.value.map((output, index) => ({
              ...output,
              index,
              tick: run.tick,
              ...(changeId && { changeId }),
            })),
          }
        : { diagnostic: result.error }),
    }
  }
  function query({ source }: LiveParams) {
    const path = source?.path
    if (
      typeof path !== 'string' ||
      !/^\/functions\/[A-Za-z][\w-]{0,63}(\/(body|bound\/[A-Za-z][\w-]{0,63}))?$/.test(path)
    )
      reject(['source', 'path'])
    const parts = path.split('/').slice(1)
    const value = descend(run.ir, parts)
    if (value === undefined || !allowed.has(parts[1])) reject(['source', 'path'])
    const definition = run.ir.functions![parts[1]]
    return {
      path,
      value,
      revision: revision(),
      parameters: definition.parameters,
      bound: Object.keys(definition.bound ?? {}),
      ...callers(run.ir, [parts[1]]),
    }
  }
  return {
    kind: 'game',
    id,
    observe,
    query,
    execute,
    apply,
    source: () => run.ir,
    checkpoint: () => run.snapshot(),
    close: () => {
      history.length = 0
      run.dispose()
    },
    capabilities: {
      events: policy.events,
      states: policy.states,
      functions: [...allowed],
      history: allowed.size > 0,
    },
  } satisfies LiveOwner
}

/** Start or restore the training and named-function examples on the same public game API. */
export function createLiveGame(
  id = 'arena',
  options: SimulationOptions & { source?: unknown; checkpoint?: unknown } = {},
) {
  const training = id === 'training'
  const scaled = lambda(['amount', 'rate'], ({ amount, rate }) => multiply(amount, rate))
  const critical = partial(
    lambda(['rate', 'amount'], ({ amount, rate }) => invoke('scaled', amount, rate)),
    2,
  )
  const damage = training ? 'damage' : 'hit'
  const { source, checkpoint, seed = 71, inputs, ...observers } = options
  const plan = compileGame(
    source ??
      game(
        functions(training ? {} : { scaled, critical }),
        entity(
          'Hero',
          component('hp', 100),
          training ? [] : [derive('power', invoke('critical', ref('hp')))],
          component('hits', 0),
          when(
            event(damage),
            increment('hp', multiply(-1, training ? payload() : invoke('critical', payload()))),
            increment('hits', 1),
            emit('damaged', payload()),
          ),
          ...(training ? [when(event('trainingHealth'), set('hp', payload()))] : []),
        ),
      ),
  )
  const run =
    checkpoint === undefined
      ? plan.create({ seed, inputs, ...observers })
      : plan.restore(checkpoint, observers)
  const health = ref('Hero', 'hp'),
    power = ref('Hero', 'power'),
    hits = ref('Hero', 'hits')
  const hasHits = plan.has(hits),
    hasPower = plan.has(power)
  return bindLiveGame(id, run, {
    events: { [damage]: { min: 1, max: 100, integer: true } },
    states: training ? { trainingHealth: { target: health, min: 0, max: 100, integer: true } } : {},
    functions: training ? [] : ['scaled', 'critical'],
    observe(simulation) {
      const hp = simulation.read(health)
      const values = { hp, ...(hasPower && { power: simulation.read(power) }) }
      return { ...values, hits: hasHits ? simulation.read(hits) : 0, observed: { Hero: values } }
    },
  })
}
