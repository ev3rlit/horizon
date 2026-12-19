import { EngineFault, issue, type ErrorSelector, type ErrorPhase } from '../result.js'
import { DependencyCycle, executionOrder } from './graph.js'
import { bindCall, type Algebra, type OperationSite } from './algebra.js'
import type {
  Bounds,
  Condition,
  Effect,
  EffectPolicy,
  Expression,
  Game,
  Location,
  Ref,
  Rule,
  Trigger,
} from './schema.js'

type Path = (string | number)[]
export class CompositionError extends EngineFault {
  constructor(path: Path, message: string, code = 'composition.invalid', phase: ErrorPhase = 'compile') {
    super(issue(code, { phase, path, message }))
  }
}
function checked(value: number, path: Path) {
  if (!Number.isFinite(value))
    throw new CompositionError(
      path,
      '계산값이 유한한 수의 범위를 벗어났습니다.',
      'math.nonFinite',
      'runtime',
    )
  return value
}
export const keyOf = (ref: Ref, local?: string) => (ref.entity ?? local) + '.' + ref.component
export const ticks = (seconds: number) => Math.round(seconds * 1e6)
type Context = { values: Float64Array; time: number; payload: number }
type Compute = (context: Context) => number
type Predicate = (context: Context) => boolean
type Handler = ErrorSelector & { body: Instruction[] }
export type Savepoint = { slots: number[]; edges: number[] }
export type Instruction = { path: Path } & (
  | { kind: 'ensure'; test: Predicate; code: string }
  | { kind: 'reject' | 'fail'; code: string }
  | { kind: 'atomic'; body: Instruction[]; save: Savepoint }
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
    case 'guard':
    case 'chance':
      return op.body.some(staged)
    default:
      return false
  }
}
export type Action = { id: string; entity: string; path: Path; instructions: Instruction[] }
export type Reaction =
  { kind: 'derive'; slot: number; compute: Compute } | { kind: 'edge'; test: Predicate; action: Action }
export type Schedule = { first: number; period: number; action: Action }
type RuleInfo = {
  id: string
  entity: string
  path: Path
  trigger: Trigger
  reads: string[]
  writes: string[]
  emits: string[]
  failures: { code: string; path: Path }[]
  handlers: (ErrorSelector & { path: Path })[]
}
export type GameGraph = {
  archetypes: { components: string[]; relations: string[]; entities: string[] }[]
  operations: OperationSite[]
  columns: { component: string; offset: number; entities: string[] }[]
  relations: { from: string; relation: string; to: string; path: Path }[]
  order: string[]
  nodes: { id: string; inputs: string[]; path: Path; bounds?: Bounds }[]
  rules: RuleInfo[]
}
const clock = '$time'

/** Resolve symbolic references and joins once. State is laid out by component,
 * densely, without allocating entityCount × componentCount cells for sparse data. */
export function linkGame(game: Game, registry: Algebra) {
  const actions = new Map<string, Action>()
  const policies = new Map<string, EffectPolicy>()
  const shapes = new Map<string, GameGraph['archetypes'][number]>()
  const operations: OperationSite[] = []
  const columns = new Map<string, string[]>()
  const entities = new Set<string>()
  const relations: GameGraph['relations'] = []
  const links = new Map<string, string>()
  const constraints = new Map<string, Bounds>()
  const paths = new Map<string, Path>()
  const writable = new Set<string>()
  const graph = new Map<string, string[]>([[clock, []]])
  const events = new Map<string, { all: Action[]; targets: Map<string, Action[]> }>()
  const timers: Schedule[] = []
  const reactions = new Map<string, Reaction>()
  const rules: RuleInfo[] = []
  const transactions: Extract<Instruction, { kind: 'atomic' }>[] = []
  const layout: GameGraph['columns'] = []
  const slots = new Map<string, number>()
  const names: string[] = []
  let work = 250000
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
  for (const { to, path } of relations)
    if (!entities.has(to)) throw new CompositionError([...path, 'to'], '알 수 없는 엔티티 ' + to)
  for (const [component, ids] of columns) {
    layout.push({ component, offset: names.length, entities: ids })
    for (const id of ids) {
      const name = id + '.' + component
      slots.set(name, names.length)
      names.push(name)
    }
  }
  const initial = new Float64Array(slots.size)
  const bounds = names.map((name) => constraints.get(name))
  function resolve(name: string, path: Path) {
    const slot = slots.get(name)
    if (slot === undefined) throw new CompositionError(path, '알 수 없는 컴포넌트 ' + name)
    return slot
  }

  function scope(entity: string, source: Path, input = false) {
    const reads = new Set<string>()
    const writes = new Set<string>()
    const emits = new Set<string>()
    const failures: RuleInfo['failures'] = []
    const handlers: RuleInfo['handlers'] = []
    function locate(node: Location) {
      if (node.kind === 'ref') return keyOf(node, entity)
      const target = links.get(entity + '.' + node.relation)
      if (!target) throw new CompositionError(source, '알 수 없는 관계 ' + entity + '.' + node.relation)
      return target + '.' + node.component
    }
    function expression(node: Expression, path: Path = [...source, 'value']): Compute {
      charge(source)
      if (typeof node === 'number') return () => node
      switch (node.kind) {
        case 'call': {
          const op = bindCall(registry, node, path)
          operations.push({ id: node.id, version: node.version, path, parameters: op.parameters })
          for (const code of op.failures) failures.push({ code, path })
          const inputs = node.args.map((arg, i) => expression(arg, [...path, 'args', i]))
          const values = new Array<number>(inputs.length)
          return (ctx) => {
            for (let i = 0; i < inputs.length; i++) values[i] = inputs[i](ctx)
            return op.run(values)
          }
        }
        case 'related':
        case 'ref': {
          const name = locate(node)
          const slot = resolve(name, source)
          reads.add(name)
          return (ctx) => ctx.values[slot]
        }
        case 'payload':
          if (!input) throw new CompositionError(source, 'payload는 입력 이벤트에서만 읽을 수 있습니다.')
          return (ctx) => ctx.payload
        case 'sine': {
          reads.add(clock)
          const rate = (2 * Math.PI) / node.period
          failures.push({ code: 'math.nonFinite', path })
          return (ctx) => checked(Math.sin(ctx.time * rate + node.phase), path)
        }
        default: {
          const left = expression(node.left, [...path, 'left']),
            right = expression(node.right, [...path, 'right'])
          if (node.kind !== 'min' && node.kind !== 'max') failures.push({ code: 'math.nonFinite', path })
          switch (node.kind) {
            case 'add':
              return (ctx) => checked(left(ctx) + right(ctx), path)
            case 'multiply':
              return (ctx) => checked(left(ctx) * right(ctx), path)
            case 'divide': {
              const code = 'math.divideByZero'
              failures.push({ code, path })
              if (node.right === 0) throw new CompositionError(path, '0으로 나눌 수 없습니다.', code)
              return (ctx) => {
                const denominator = right(ctx)
                if (denominator === 0)
                  throw new CompositionError(path, '0으로 나눌 수 없습니다.', code, 'runtime')
                return checked(left(ctx) / denominator, path)
              }
            }
            case 'min':
              return (ctx) => Math.min(left(ctx), right(ctx))
            case 'max':
              return (ctx) => Math.max(left(ctx), right(ctx))
          }
        }
      }
    }
    function condition(node: Condition, path: Path = [...source, 'trigger']): Predicate {
      charge(source)
      if (node.kind === 'not') {
        const test = condition(node.condition, [...path, 'condition'])
        return (ctx) => !test(ctx)
      }
      if ('conditions' in node) {
        const terms = node.conditions.map((term, i) => condition(term, [...path, 'conditions', i]))
        return node.kind === 'and'
          ? (ctx) => terms.every((test) => test(ctx))
          : (ctx) => terms.some((test) => test(ctx))
      }
      const left = expression(node.left, [...path, 'left']),
        right = expression(node.right, [...path, 'right'])
      switch (node.kind) {
        case 'above':
          return (ctx) => left(ctx) > right(ctx)
        case 'below':
          return (ctx) => left(ctx) < right(ctx)
        case 'equals':
          return (ctx) => left(ctx) === right(ctx)
      }
    }
    function instructions(nodes: Effect[], parent: Path = source): Instruction[] {
      return nodes.map((node, i) => instruction(node, [...parent, 'effects', i]))
    }
    function instruction(node: Effect, path: Path): Instruction {
      charge(path)
      switch (node.kind) {
        case 'reject':
        case 'fail':
          failures.push({ code: node.code, path })
          return { kind: node.kind, code: node.code, path }
        case 'ensure':
          failures.push({ code: node.code, path })
          return {
            kind: 'ensure',
            code: node.code,
            test: condition(node.condition, [...path, 'condition']),
            path,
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
            return { ...selector, body: instructions(effects, at) }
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
          const name = locate(node.target)
          const slot = resolve(name, path)
          if (!writable.has(name)) throw new CompositionError(path, '파생 값은 쓸 수 없습니다. ' + name)
          writes.add(name)
          return { kind: node.kind, id: node.id, slot, path }
        }
        default: {
          const value = expression(node.value, [...path, 'value'])
          const name = locate(node.target)
          const slot = resolve(name, source)
          if (!writable.has(name))
            throw new CompositionError(source, '파생 값은 쓸 수 없습니다. ' + name)
          writes.add(name)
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
    return { reads, writes, emits, failures, handlers, expression, condition, instructions }
  }

  const namedRules = new Set<string>()
  function register(entity: string, id: string, path: Path, rule: Rule) {
    if (rule.id) {
      if (namedRules.has(id)) throw new CompositionError([...path, 'id'], '중복 규칙 ' + id)
      namedRules.add(id)
    }
    const { trigger } = rule
    const compiler = scope(entity, path, trigger.kind === 'event')
    const action = { id, entity, path, instructions: compiler.instructions(rule.effects) }
    actions.set(id, action)
    switch (trigger.kind) {
      case 'event': {
        // Broadcast and targeted delivery keep identical declaration order.
        // A single-entity input should never scan the entire ECS query.
        let routes = events.get(trigger.name)
        if (!routes) {
          routes = { all: [], targets: new Map() }
          events.set(trigger.name, routes)
        }
        routes.all.push(action)
        const actions = routes.targets.get(entity)
        if (actions) actions.push(action)
        else routes.targets.set(entity, [action])
        break
      }
      case 'at':
        timers.push({ first: ticks(trigger.time), period: 0, action })
        break
      case 'every': {
        const period = ticks(trigger.period)
        timers.push({ first: period, period, action })
        break
      }
      default: {
        const test = compiler.condition(trigger)
        paths.set(id, path)
        graph.set(id, [...compiler.reads])
        for (const name of compiler.writes) graph.get(name)!.push(id)
        reactions.set(id, { kind: 'edge', test, action })
      }
    }
    rules.push({
      id,
      entity,
      path,
      trigger,
      reads: [...compiler.reads],
      writes: [...compiler.writes],
      emits: [...compiler.emits],
      failures: compiler.failures,
      handlers: compiler.handlers,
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
        graph.set(name, [...compiler.reads])
        reactions.set(name, { kind: 'derive', slot, compute })
      }
    }
    entity.rules.forEach((rule, j) =>
      register(entity.id, entity.id + '#' + (rule.id ?? j), ['entities', i, 'rules', j], rule),
    )
  }
  const systems = new Set<string>()
  for (const [i, system] of game.systems.entries()) {
    const path = ['systems', i]
    if (systems.has(system.id)) throw new CompositionError([...path, 'id'], '중복 시스템 ' + system.id)
    systems.add(system.id)
    const rows = columns.get(system.query[0]) ?? []
    let found = false
    for (const entity of rows) {
      charge(path)
      if (!system.query.every((component) => slots.has(entity + '.' + component))) continue
      found = true
      system.rules.forEach((rule, j) =>
        register(entity, system.id + '/' + entity + '#' + (rule.id ?? j), [...path, 'rules', j], rule),
      )
    }
    if (!found && !system.allowEmpty)
      throw new CompositionError([...path, 'query'], '시스템과 일치하는 엔티티가 없습니다. ' + system.id)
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
    const inputs = graph.get(id)!
    const reaction = reactions.get(id)
    if (inputs.some((name) => continuous.has(name))) continuous.add(id)
    if (!reaction) continue
    // An edge must be independent of how often a renderer samples the clock.
    if (reaction.kind === 'edge' && continuous.has(id))
      throw new CompositionError(paths.get(id)!, '연속 신호는 every와 guard로 표본 시각을 지정하세요.')
    const index = steps.length
    steps.push(reaction)
    for (const input of inputs) {
      if (input === clock) temporal.push(index)
      else dependents[slots.get(input)!].push(index)
    }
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
            transaction.save.edges.push(index)
            stack.push(...reaction.action.instructions)
          }
        }
      }
    }
    transaction.save.slots = [...touched]
  }
  const description: GameGraph = {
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
  return {
    ir: game,
    registry,
    actions,
    description,
    slots,
    names,
    initial,
    bounds,
    links,
    steps,
    dependents,
    temporal,
    timers,
    actionsFor(event: string, entity?: string) {
      const routes = events.get(event)
      return entity === undefined ? routes?.all : routes?.targets.get(entity)
    },
  }
}
export type Layout = ReturnType<typeof linkGame>
