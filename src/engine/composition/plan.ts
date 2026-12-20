import { EngineFault, errorDetails, issue, type EngineIssue, type ErrorSelector } from '../result.js'
import { matchesRow, resolveSlot, referenceError } from './references.js'
import { accessWalker } from './access.js'
import { bindReason, type BoundReason } from './reason.js'
import { calculation, clock, CompositionError, unbound, type FoldCounts } from './calculation.js'
export { CompositionError } from './calculation.js'
import { DependencyCycle, executionOrder } from './graph.js'
import type { Algebra, OperationSite } from './algebra.js'
import type {
  Bounds,
  Effect,
  EffectPolicy,
  Reason,
  Game,
  Location,
  PortContract,
  Ref,
  Rule,
  Trigger,
  ChangeTrigger,
  EventValue,
  EventField,
} from './schema.js'
import { changeFields, eventContracts } from './fields.js'
import { checkPort, checkPortUse, portClocks } from './ports.js'
import { ticks } from '../chrono/ticks.js'
import { frequencyOf, type Frequency } from './frequency.js'

type Path = (string | number)[]
export const keyOf = (ref: Ref, local?: string) => (ref.entity ?? local) + '.' + ref.component
export { ticks }
export type LocalValue = { readonly value: number; readonly outer?: LocalValue }
export type Context = {
  values: Float64Array
  tick: number
  payload: EventValue
  caught?: EngineIssue
  locals?: LocalValue
}
type Compute = (context: Context) => number
type Predicate = (context: Context) => boolean
type Handler = ErrorSelector & { body: Instruction[] }
export type Savepoint = { slots: number[]; edges: number[] }
export type Instruction = { path: Path } & (
  | ({ kind: 'ensure'; test: Predicate } & BoundReason<Context>)
  | ({ kind: 'reject' | 'fail' } & BoundReason<Context>)
  | { kind: 'atomic'; body: Instruction[]; save: Savepoint }
  | { kind: 'withValue'; value: Compute; body: Instruction[] }
  | { kind: 'recover'; body: Instruction[]; handlers: Handler[] }
  | { kind: 'set' | 'increment'; slot: number; value: Compute }
  | {
      kind: 'boost'
      slot: number
      value: Compute
      duration: number
      pulse: boolean
      policy?: EffectPolicy
    }
  | { kind: 'dispel' | 'cancel'; slot: number; id: string }
  | { kind: 'emit'; name: string; value: Compute }
  | { kind: 'wait'; duration: number }
  | { kind: 'sequence'; stages: Instruction[][] }
  | { kind: 'parallel'; body: Instruction[]; staged: boolean }
  | { kind: 'chance'; probability: number; body: Instruction[] }
  | { kind: 'guard'; test: Predicate; body: Instruction[] }
)
/** Walk compiled instructions without evaluating expressions or host code. */
export function* instructionsIn(body: readonly Instruction[]): Generator<Instruction> {
  for (const op of body) {
    yield op
    if ('body' in op) yield* instructionsIn(op.body)
    if (op.kind === 'recover') for (const handler of op.handlers) yield* instructionsIn(handler.body)
    if (op.kind === 'sequence') for (const stage of op.stages) yield* instructionsIn(stage)
  }
}

function staged(op: Instruction): boolean {
  switch (op.kind) {
    case 'wait':
    case 'sequence':
    case 'recover':
    case 'atomic':
      return true
    case 'parallel':
      return op.staged
    case 'withValue':
    case 'guard':
    case 'chance':
      return op.body.some(staged)
    default:
      return false
  }
}
export type Action = {
  id: string
  entity: string
  path: Path
  instructions: Instruction[]
  fields?: readonly EventField[]
  change?: { slot: number; direction: ChangeTrigger['direction'] }
}
export type Reaction =
  | { kind: 'derive'; slot: number; compute: Compute }
  | { kind: 'edge'; test: Predicate; action: Action; watches: string[] }
  | { kind: 'changed'; action: Action; watches: string[] }
export type Schedule = {
  first: number
  period: number
  action: Action
  deadline?: number
  frequency?: Frequency
  origin?: number
}
type RuleInfo = {
  id: string
  entity: string
  path: Path
  trigger: Trigger
  reads: string[]
  /** Observed at the point of failure, without scheduling new work. */
  detailReads?: string[]
  /** Lexical sources of numeric metadata. These do not watch any live ECS column. */
  reported?: { id: string; path: Path; handler: Path; optional: boolean }[]
  /** Each use belongs to exactly one declaration, including through shadowing. */
  bindings?: { id: string; path: Path; uses: Path[] }[]
  /** Only the trigger's dependencies wake a rising edge. */
  watches?: string[]
  writes: string[]
  emits: string[]
  failures: { code: string; path: Path }[]
  handlers: (ErrorSelector & { path: Path })[]
}
export type GameGraph = {
  folded: Readonly<FoldCounts>
  archetypes: { components: string[]; relations: string[]; entities: string[] }[]
  operations: OperationSite[]
  columns: { component: string; offset: number; entities: string[] }[]
  relations: { from: string; relation: string; to: string; path: Path }[]
  order: string[]
  nodes: { id: string; inputs: string[]; path: Path; bounds?: Bounds }[]
  rules: RuleInfo[]
}

// Only engine-owned declarations reach this point after validation and
// freezing. A host's shallow Object.freeze is not evidence of a stable port.
const contracts = new WeakMap<Game, ReadonlyMap<string, PortContract>>()
export const publishedPorts = (ir: Game) => contracts.get(ir)

/** Resolve symbolic references and joins once. State is laid out by component,
 * densely, without allocating entityCount × componentCount cells for sparse data. */
export function linkGame(game: Game, registry: Algebra) {
  const actions = new Map<string, Action>()
  const policies = new Map<string, EffectPolicy>()
  const shapes = new Map<string, GameGraph['archetypes'][number]>()
  const operations: OperationSite[] = []
  const folded = { expressions: 0, predicates: 0 }
  const columns = new Map<string, string[]>()
  const entities = new Set<string>()
  const relations: GameGraph['relations'] = []
  const links = new Map<string, string>()
  const constraints = new Map<string, Bounds>()
  const registerClock = portClocks()
  const published = new Map<string, PortContract>()
  const paths = new Map<string, Path>()
  const writable = new Set<string>()
  const graph = new Map<string, string[]>([[clock, []]])
  const events = new Map<
    string,
    {
      broadcast?: Action[]
      targets: Map<string, Action[]>
      fields: Action['fields']
    }
  >()
  const timers: Schedule[] = []
  const deadlines = new Map<number, Path>()
  const observedChanges = new Set<number>()
  const reactions = new Map<string, Reaction>()
  const derivedFailures = new Map<number, RuleInfo['failures']>()
  const rules: RuleInfo[] = []
  const transactions: Extract<Instruction, { kind: 'atomic' }>[] = []
  const layout: GameGraph['columns'] = []
  const slots = new Map<string, number>()
  const names: string[] = []
  const limit = 250000
  let work = limit
  const bindings = { entities, links, writable, slots, columns }
  function charge(path: Path) {
    if (--work < 0) throw new CompositionError(path, '실행 계획의 크기 한도를 초과했습니다.')
  }
  for (const [i, entity] of game.entities.entries()) {
    const path = ['entities', i]
    if (entities.has(entity.id)) throw new CompositionError([...path, 'id'], '중복 엔티티 ' + entity.id)
    entities.add(entity.id)
    const components = entity.components.map((c) => c.id).sort()
    const relationIds = (entity.relations ?? []).map((r) => r.id).sort()
    const shapeKey = components.join(',') + '|' + relationIds.join(',')
    const shape = shapes.get(shapeKey) ?? {
      components,
      relations: relationIds,
      entities: [] as string[],
    }
    shape.entities.push(entity.id)
    shapes.set(shapeKey, shape)
    for (const [j, c] of entity.components.entries()) {
      const name = entity.id + '.' + c.id
      const source = [...path, 'components', j]
      if (paths.has(name)) throw new CompositionError([...source, 'id'], '중복 컴포넌트 ' + name)
      if (c.port) {
        checkPort(c, source, registerClock)
        published.set(name, c.port)
      }
      paths.set(name, source)
      graph.set(name, [])
      const list = columns.get(c.id) ?? []
      list.push(entity.id)
      columns.set(c.id, list)
      if (c.kind === 'component') {
        writable.add(name)
        if (c.bounds) {
          if (c.bounds.min > c.bounds.max)
            throw new CompositionError([...source, 'bounds'], '최솟값이 최댓값을 초과합니다.')
          if (c.initial < c.bounds.min || c.initial > c.bounds.max)
            throw new CompositionError([...source, 'initial'], '초깃값이 허용 범위를 벗어났습니다.')
          constraints.set(name, c.bounds)
        }
      }
    }
    for (const [j, { id, to }] of (entity.relations ?? []).entries()) {
      const key = entity.id + '.' + id
      const source = [...path, 'relations', j]
      if (links.has(key)) throw new CompositionError([...source, 'id'], '중복 관계 ' + key)
      links.set(key, to)
      relations.push({ from: entity.id, relation: id, to, path: source })
    }
  }
  for (const [component, ids] of columns) {
    layout.push({ component, offset: names.length, entities: ids })
    for (const id of ids) {
      const name = id + '.' + component
      slots.set(name, names.length)
      names.push(name)
    }
  }
  for (const { from, to, path } of relations)
    if (!entities.has(to))
      throw referenceError(game, bindings, from, path, 'relation', { member: 'to', subject: to }, limit)
  const initial = new Float64Array(slots.size)
  const bounds = names.map((name) => constraints.get(name))
  function scope(entity: string, source: Path, input: boolean | readonly EventField[] = false) {
    const reads = new Set<string>()
    const writes = new Set<string>()
    const emits = new Set<string>()
    const failures: RuleInfo['failures'] = []
    const handlers: RuleInfo['handlers'] = []
    const reported: NonNullable<RuleInfo['reported']> = []
    const declarations: NonNullable<RuleInfo['bindings']> = []
    const lexical: typeof declarations = []
    let activeHandler: Path | undefined
    function locate(node: Location, path: Path, write = false) {
      const slot = resolveSlot(bindings, entity, node, write)
      if (typeof slot !== 'number')
        throw referenceError(
          game,
          bindings,
          entity,
          write ? [...path, 'target'] : path,
          write ? 'write' : 'read',
          slot,
          limit,
        )
      if (write) writes.add(names[slot])
      return slot
    }
    function calculate(reads: Set<string>) {
      return calculation<Context>({
        folded,
        registry,
        input,
        source,
        reads,
        operations,
        failures,
        charge,
        local(id, path) {
          const index = lexical.findLastIndex((site) => site.id === id)
          if (index < 0) return
          lexical[index].uses.push(path)
          // Resolve names at link time. A delayed read follows the same
          // number of enclosing bindings after restore or ECS relocation.
          const depth = lexical.length - 1 - index
          return (ctx) => {
            let scope = ctx.locals
            for (let i = 0; i < depth; i++) scope = scope?.outer
            if (!scope)
              throw new EngineFault(
                issue('binding.missing', { kind: 'invariant', path, context: { id } }),
              )
            return scope.value
          }
        },
        reported(id, path, optional) {
          if (!activeHandler) return
          reported.push({ id, path, optional, handler: activeHandler })
          return (ctx) => {
            const values = ctx.caught && errorDetails(ctx.caught)
            return values && Object.hasOwn(values, id) ? values[id] : undefined
          }
        },
        read(node, path) {
          const slot = locate(node, path)
          reads.add(names[slot])
          return (ctx) => ctx.values[slot]
        },
      })
    }
    const { expression, condition } = calculate(reads)
    let observations: { reads: Set<string>; expression: typeof expression } | undefined
    function explain({ code, details }: Reason, path: Path) {
      if (!details) return { code }
      if (!observations) {
        const reads = new Set<string>()
        observations = { reads, expression: calculate(reads).expression }
      }
      return bindReason({ code, details }, path, observations.expression)
    }
    function instructions(nodes: Effect[], parent: Path = source): Instruction[] {
      return nodes.map((node, i) => instruction(node, [...parent, 'effects', i]))
    }
    function instruction(node: Effect, path: Path): Instruction {
      charge(path)
      switch (node.kind) {
        case 'reject':
        case 'fail':
        case 'ensure': {
          failures.push({ code: node.code, path })
          if (node.kind === 'ensure') {
            const test = condition(node.condition, [...path, 'condition'])
            return { kind: node.kind, test, ...explain(node, path), path }
          }
          return { kind: node.kind, ...explain(node, path), path }
        }
        case 'withValue': {
          const value = expression(node.value, [...path, 'value'])
          const site = { id: node.id, path, uses: [] }
          declarations.push(site)
          lexical.push(site)
          try {
            return { kind: 'withValue', value, body: instructions(node.effects, path), path }
          } finally {
            lexical.pop()
          }
        }
        case 'atomic': {
          const block: Extract<Instruction, { kind: 'atomic' }> = {
            kind: 'atomic',
            body: instructions(node.effects, path),
            save: { slots: [], edges: [] },
            path,
          }
          transactions.push(block)
          return block
        }
        case 'recover': {
          const body = instructions(node.effects, path)
          const branches = node.handlers.map(({ effects, ...selector }, index) => {
            const at = [...path, 'handlers', index]
            if (selector.kind === 'invariant')
              throw new CompositionError(
                at,
                '엔진 불변식 위반은 복구할 수 없습니다.',
                'recovery.invariant',
              )
            if (
              node.handlers
                .slice(0, index)
                .some(
                  (prev) =>
                    prev.code === selector.code &&
                    (prev.kind === undefined || prev.kind === selector.kind),
                )
            )
              throw new CompositionError(at, '앞 처리기가 같은 오류를 처리합니다.', 'recovery.shadowed')
            handlers.push({ ...selector, path: at })
            const parent = activeHandler
            activeHandler = at
            try {
              return { ...selector, body: instructions(effects, at) }
            } finally {
              activeHandler = parent
            }
          })
          return { kind: 'recover', body, handlers: branches, path }
        }
        case 'wait':
          return { kind: 'wait', duration: ticks(node.duration), path }
        case 'sequence':
          return {
            kind: 'sequence',
            stages: instructions(node.effects, path).map((item) => [item]),
            path,
          }
        case 'parallel': {
          let fallible = 0
          const body = node.effects.map((child, i) => {
            const before = failures.length
            const childOp = instruction(child, [...path, 'effects', i])
            if (failures.length > before) fallible++
            return childOp
          })
          if (fallible > 1) failures.push({ code: 'parallel.failed', path })
          return { kind: 'parallel', body, path, staged: body.some(staged) }
        }
        case 'guard':
          return {
            kind: 'guard',
            test: condition(node.condition, [...path, 'condition']),
            body: instructions(node.effects, path),
            path,
          }
        case 'chance':
          return {
            kind: 'chance',
            probability: node.probability,
            body: instructions(node.effects, path),
            path,
          }
        case 'emit':
          emits.add(node.name)
          return {
            kind: 'emit',
            name: node.name,
            value: expression(node.value, [...path, 'value']),
            path,
          }
        case 'dispel':
        case 'cancel': {
          const slot = locate(node.target, path, true)
          return { kind: node.kind, id: node.id, slot, path }
        }
        default: {
          const value = expression(node.value, [...path, 'value'])
          const slot = locate(node.target, path, true)
          const name = names[slot]
          if (node.kind === 'boost') {
            const pulse = node.curve === 'pulse'
            if (pulse) graph.get(name)!.push(clock)
            if (node.policy) {
              const key = name + '#' + node.policy.id
              const prev = policies.get(key)
              if (prev && JSON.stringify(prev) !== JSON.stringify(node.policy))
                throw new CompositionError(
                  [...path, 'policy'],
                  '같은 효과에 다른 정책이 있습니다. ' + key,
                  'effect.conflict',
                )
              policies.set(key, node.policy)
            }
            return {
              kind: 'boost',
              slot,
              value,
              duration: ticks(node.duration),
              pulse,
              path,
              policy: node.policy,
            }
          }
          return { kind: node.kind, slot, value, path }
        }
      }
    }
    return {
      reads,
      get detailReads() {
        return observations?.reads
      },
      writes,
      emits,
      failures,
      handlers,
      reported,
      declarations,
      expression,
      calculate,
      instructions,
      locate,
    }
  }

  const namedRules = new Set<string>()
  const declareEvent = eventContracts()
  const rates = new Map<Trigger, Frequency>()
  function declare(trigger: Trigger, path: Path) {
    if (trigger.kind === 'frequency') rates.set(trigger, frequencyOf(trigger, [...path, 'trigger']))
    else declareEvent(trigger, path)
  }
  function register(entity: string, id: string, path: Path, rule: Rule) {
    if (rule.id) {
      if (namedRules.has(id)) throw new CompositionError([...path, 'id'], '중복 규칙 ' + id)
      namedRules.add(id)
    }
    const { trigger } = rule
    const fields =
      trigger.kind === 'event' ? trigger.fields : trigger.kind === 'changed' ? changeFields : undefined
    const compiler = scope(entity, path, fields ?? trigger.kind === 'event')
    const action: Action = {
      id,
      entity,
      path,
      fields,
      instructions: compiler.instructions(rule.effects),
    }
    actions.set(id, action)
    let watches: string[] | undefined
    switch (trigger.kind) {
      case 'event': {
        // Broadcast and targeted delivery keep identical declaration order.
        // A single-entity input should never scan the entire ECS query.
        let routes = events.get(trigger.name)
        if (!routes) {
          // Only a broadcastable contract needs a second index of every action.
          routes = { broadcast: trigger.target ? undefined : [], targets: new Map(), fields }
          events.set(trigger.name, routes)
        }
        routes.broadcast?.push(action)
        const actions = routes.targets.get(entity)
        if (actions) actions.push(action)
        else routes.targets.set(entity, [action])
        break
      }
      case 'at':
        timers.push({ first: ticks(trigger.time), period: 0, action })
        break
      case 'deadline': {
        const origin = [...path, 'trigger', 'tick']
        const slot = compiler.locate(trigger.tick, origin)
        compiler.reads.add(names[slot])
        if (!deadlines.has(slot)) deadlines.set(slot, origin)
        // Only strictly future instants can run. This is a temporal
        // dependency, so a rule can safely rearm its own column.
        timers.push({ first: Infinity, period: 0, action, deadline: slot })
        break
      }
      case 'every': {
        const period = ticks(trigger.period)
        timers.push({ first: period, period, action })
        break
      }
      case 'frequency': {
        const frequency = rates.get(trigger)!
        const { period, count, remainder, bias } = frequency
        timers.push({
          first: period + Number(remainder + bias >= count),
          period,
          frequency,
          origin: 0,
          action,
        })
        break
      }
      default: {
        // Keep sampled values in the topological order. A change to one of
        // them alone cannot wake this predicate or cause its effects to run.
        if (trigger.kind === 'changed') {
          const origin = [...path, 'trigger', 'source']
          const slot = compiler.locate(trigger.source, origin)
          const name = names[slot]
          observedChanges.add(slot)
          watches = [name]
          action.change = { slot, direction: trigger.direction }
          reactions.set(id, { kind: 'changed', action, watches })
        } else {
          const observed = new Set<string>()
          const test = compiler.calculate(observed).condition(trigger)
          watches = [...observed]
          reactions.set(id, { kind: 'edge', test, action, watches })
        }
        for (const name of watches) compiler.reads.add(name)
        paths.set(id, path)
        graph.set(id, [...compiler.reads])
        for (const name of compiler.writes) graph.get(name)!.push(id)
      }
    }
    // Diagnostic observability must not change topological ordering. Include
    // these reads in port checks, structural edits and inspection only.
    const detailReads = compiler.detailReads
    if (detailReads) for (const name of detailReads) compiler.reads.add(name)
    if (rule.ports) {
      for (const [i, use] of rule.ports.entries()) {
        charge(path)
        const name = keyOf(use.ref)
        const origin = [...path, 'ports', i]
        const access = use.direction === 'output' ? compiler.reads : compiler.writes
        if (!access.has(name))
          throw new CompositionError(
            [...origin, 'ref'],
            '규칙이 사용하지 않는 포트 ' + name,
            'signal.unused',
          )
        checkPortUse(name, use, published.get(name), [...paths.get(name)!, 'port'])
      }
    }
    rules.push({
      id,
      entity,
      path,
      trigger,
      reads: [...compiler.reads],
      ...(detailReads?.size && { detailReads: [...detailReads] }),
      ...(watches && { watches }),
      writes: [...compiler.writes],
      emits: [...compiler.emits],
      failures: compiler.failures,
      handlers: compiler.handlers,
      ...(compiler.reported.length && { reported: compiler.reported }),
      ...(compiler.declarations.length && { bindings: compiler.declarations }),
    })
  }
  for (const [i, entity] of game.entities.entries()) {
    for (const c of entity.components) {
      const name = entity.id + '.' + c.id
      const slot = slots.get(name)!
      if (c.kind === 'component') initial[slot] = c.initial
      else {
        const compiler = scope(entity.id, paths.get(name)!)
        const compute = compiler.expression(c.value)
        if (compiler.failures.length) derivedFailures.set(slot, compiler.failures)
        graph.set(name, [...compiler.reads])
        reactions.set(name, { kind: 'derive', slot, compute })
      }
    }
    entity.rules.forEach((rule, j) => {
      const path = ['entities', i, 'rules', j]
      declare(rule.trigger, path)
      register(entity.id, entity.id + '#' + (rule.id ?? j), path, rule)
    })
  }
  const systems = new Set<string>()
  for (const [i, system] of game.systems.entries()) {
    const path = ['systems', i]
    if (systems.has(system.id)) throw new CompositionError([...path, 'id'], '중복 시스템 ' + system.id)
    systems.add(system.id)
    system.rules.forEach((rule, j) => declare(rule.trigger, [...path, 'rules', j]))
    const rows = columns.get(system.query[0]) ?? []
    let found = false
    for (const entity of rows) {
      charge(path)
      if (!matchesRow(bindings, entity, system.query)) continue
      found = true
      system.rules.forEach((rule, j) =>
        register(entity, system.id + '/' + entity + '#' + (rule.id ?? j), [...path, 'rules', j], rule),
      )
    }
    if (!found) {
      if (!system.allowEmpty)
        throw new CompositionError(
          [...path, 'query'],
          '시스템과 일치하는 엔티티가 없습니다. ' + system.id,
        )
      // Component lookups need a row. Lexical scope is already known.
      const syntax = accessWalker({ read() {}, write() {}, unbound })
      system.rules.forEach((rule, j) => syntax.rule(rule, [...path, 'rules', j]))
    }
  }

  let order: string[]
  try {
    order = executionOrder(graph)
  } catch (error) {
    if (error instanceof DependencyCycle)
      throw new CompositionError(paths.get(error.cycle[0]) ?? [], error.message)
    throw error
  }
  const continuous = new Set([clock])
  const dependents: number[][] = names.map(() => [])
  const temporal: number[] = []
  const steps: Reaction[] = []
  for (const id of order) {
    const reaction = reactions.get(id)
    const inputs = reaction && reaction.kind !== 'derive' ? reaction.watches : graph.get(id)!
    if (inputs.some((name) => continuous.has(name))) continuous.add(id)
    if (!reaction) continue
    // An edge must be independent of how often a renderer samples the clock.
    if (reaction.kind === 'edge' && continuous.has(id))
      throw new CompositionError(paths.get(id)!, '연속 신호는 every와 guard로 표본 시각을 지정하세요.')
    if (reaction.kind === 'changed' && continuous.has(id))
      throw new CompositionError(
        [...paths.get(id)!, 'trigger', 'source'],
        '변경을 관찰하려면 이산 열을 지정하세요.',
        'reactive.continuous',
      )
    const index = steps.length
    steps.push(reaction)
    for (const input of inputs) {
      if (input === clock) temporal.push(index)
      else dependents[slots.get(input)!].push(index)
    }
  }
  for (const [slot, path] of deadlines) {
    if (continuous.has(names[slot]))
      throw new CompositionError(path, '예약 시각은 이산 값으로 선언하세요.', 'schedule.continuous')
  }
  // Compile a sparse undo set per atomic region. A write can trigger further
  // writes through derived values and rising-edge systems in other entities.
  for (const transaction of transactions) {
    const touched = new Set<number>()
    const visited = new Set<number>()
    const stack = [...transaction.body]
    while (stack.length) {
      const op = stack.pop()!
      charge(transaction.path)
      if (
        op.kind === 'wait' ||
        op.kind === 'chance' ||
        op.kind === 'boost' ||
        op.kind === 'cancel' ||
        op.kind === 'dispel'
      )
        throw new CompositionError(
          op.path,
          'atomic 범위에서 되돌릴 수 없는 연산입니다. ' + op.kind + ' · ' + transaction.path.join('.'),
          'atomic.unsupported',
        )
      if ('body' in op) stack.push(...op.body)
      if (op.kind === 'recover') for (const branch of op.handlers) stack.push(...branch.body)
      if (op.kind === 'sequence') for (const stage of op.stages) stack.push(...stage)
      if (!('slot' in op)) continue
      const pending = [op.slot]
      for (const slot of pending) {
        if (touched.has(slot)) continue
        touched.add(slot)
        for (const index of dependents[slot]) {
          if (visited.has(index)) continue
          charge(transaction.path)
          visited.add(index)
          const reaction = steps[index]
          if (reaction.kind === 'derive') pending.push(reaction.slot)
          else {
            if (reaction.kind === 'edge') transaction.save.edges.push(index)
            stack.push(...reaction.action.instructions)
          }
        }
      }
    }
    transaction.save.slots = [...touched]
  }
  const description: GameGraph = {
    folded,
    archetypes: [...shapes.values()],
    operations,
    columns: layout,
    relations,
    order,
    nodes: order.map((id) => ({
      id,
      inputs: [...new Set(graph.get(id))],
      path: paths.get(id) ?? [],
      ...(constraints.has(id) && { bounds: constraints.get(id) }),
    })),
    rules,
  }
  contracts.set(game, published)
  return {
    ir: game,
    registry,
    actions,
    description,
    derivedFailures,
    slots,
    names,
    initial,
    bounds,
    links,
    steps,
    dependents,
    temporal,
    timers,
    deadlines,
    observedChanges,
    fieldsFor: (event: string) => events.get(event)?.fields,
    requiresTarget(event: string) {
      const routes = events.get(event)
      return routes !== undefined && routes.broadcast === undefined
    },
    actionsFor(event: string, entity?: string) {
      const routes = events.get(event)
      return entity === undefined ? routes?.broadcast : routes?.targets.get(entity)
    },
  }
}
export type Layout = ReturnType<typeof linkGame>
