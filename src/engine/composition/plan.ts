import { validRange } from '../random.js'
import { optimizationSettings, type OptimizationSettings } from './optimization.js'
import { collection, type Collection, type Recorder } from './telemetry.js'
import type { RuleCache } from './incremental.js'
import { gameWorkBudget } from './game-tree.js'
import { linkRelations, type Edge } from './relations.js'
import { openCatalogs } from '../game-data/catalog.js'
import { checkedData, checkType } from './data.js'
import { descend } from '../declarations.js'
import { EngineFault, errorDetails, issue, type EngineIssue, type ErrorSelector } from '../result.js'
import { matchesRow, resolveSlot, referenceError } from './references.js'
import { accessWalker } from './access.js'
import { expandFunctions, relocate } from './function-link.js'
import { bindReason, type BoundReason } from './reason.js'
import { checkUnit, checkWithin } from '../units/range.js'
import {
  calculation,
  dimensions,
  clock,
  CompositionError,
  unbound,
  type FoldCounts,
  missingFunction,
} from './calculation.js'
export { CompositionError } from './calculation.js'
import { DependencyCycle, executionOrder } from './graph.js'
import type { Algebra, OperationSite } from './algebra.js'
import type {
  Bounds,
  Expression,
  Condition,
  NumericType,
  DataValue,
  StoredType,
  Effect,
  EffectPolicy,
  Reason,
  Game,
  Location,
  PortContract,
  Rule,
  Trigger,
  ChangeTrigger,
  EventValue,
  EventField,
  Random,
} from './schema.js'
import { changeFields, eventContracts } from './fields.js'
import { checkPort, checkPortUse, portClocks } from './ports.js'
import { ticks } from '../chrono/ticks.js'
import { frequencyOf, type Frequency } from './frequency.js'

type Path = (string | number)[]
import {
  columnOf,
  fieldAt,
  isNumeric,
  keyOf,
  placementOf,
  templatesOf,
  validNumber,
  type FieldDescription,
} from './model.js'
export { keyOf }
export { ticks }
export type LocalValue = { readonly value: number; readonly outer?: LocalValue }
export type Context = {
  recorder?: Recorder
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
  | { kind: 'withValue'; value: Compute | Draw; body: Instruction[] }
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
/** Bounds are read before the draw, so an invalid range consumes nothing. */
export type Draw = { min: Compute; max: Compute; integer: boolean; path: Path }
export const draws = (op: Instruction) =>
  op.kind === 'chance' || (op.kind === 'withValue' && typeof op.value === 'object')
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
  relationReads?: string[]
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
  stored?: { component: string; entities: string[] }[]
  relations: Edge[]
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
export function linkGame(ir: Game, ...options: LinkOptions) {
  const game = expandFunctions(ir)
  try {
    return linkExpanded(ir, game, ...options)
  } catch (error) {
    throw game === ir ? error : relocate(ir, error)
  }
}
type LinkOptions = Parameters<typeof linkExpanded> extends [Game, Game, ...infer R] ? R : never
function linkExpanded(
  ir: Game,
  game: Game,
  registry: Algebra,
  settings: OptimizationSettings = optimizationSettings(),
  capture: Collection = collection(),
  cache?: RuleCache,
) {
  const optimized = { pruned: 0, reused: 0, fused: 0 }
  const actions = new Map<string, Action>()
  const policies = new Map<string, EffectPolicy>()
  const shapes = new Map<string, GameGraph['archetypes'][number]>()
  const operations: OperationSite[] = []
  const folded = { expressions: 0, predicates: 0 }
  const templates = templatesOf(game)
  const catalog = game.catalog && openCatalogs(game.catalog)
  const stored = new Map<string, { type: StoredType; value?: DataValue }>()
  const sources = new Map<string, FieldDescription>()
  const types = new Map<string, NumericType>()
  const invariants: { entity: string; condition: Condition; path: Path }[] = []
  const columns = new Map<string, string[]>()
  const members = new Set<string>()
  const cells = new Map<string, { entity: string; initial?: number; computed?: Expression }>()
  const storage = new Map<string, string[]>()
  function allocate(
    entity: string,
    column: string,
    path: Path,
    initial?: number,
    computed?: Expression,
  ) {
    const name = entity + '.' + column
    cells.set(name, { entity, initial, computed })
    paths.set(name, path)
    graph.set(name, [])
    const rows = storage.get(column) ?? []
    rows.push(entity)
    storage.set(column, rows)
  }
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
  let work = gameWorkBudget(game)
  const bindings = { entities, links, writable, slots, columns, members, definitions: game.types }
  function charge(path: Path) {
    if (--work < 0) throw new CompositionError(path, '실행 계획의 크기 한도를 초과했습니다.')
  }
  for (const [i, entity] of game.entities.entries()) {
    const path = ['entities', i]
    if (entities.has(entity.id)) throw new CompositionError([...path, 'id'], '중복 엔티티 ' + entity.id)
    entities.add(entity.id)
    const { components: parts, fieldsOf } = placementOf(templates, entity, i)
    const components = parts.map((c) => c.id).sort()
    const relationIds = [...new Set((entity.relations ?? []).map((r) => r.id))].sort()
    const shapeKey = components.join(',') + '|' + relationIds.join(',')
    const shape = shapes.get(shapeKey) ?? {
      components,
      relations: relationIds,
      entities: [] as string[],
    }
    shape.entities.push(entity.id)
    shapes.set(shapeKey, shape)
    for (const [j, c] of parts.entries()) {
      const name = entity.id + '.' + c.id
      const source = [...path, 'components', j]
      if (members.has(name)) throw new CompositionError([...source, 'id'], '중복 컴포넌트 ' + name)
      members.add(name)
      const list = columns.get(c.id) ?? []
      list.push(entity.id)
      columns.set(c.id, list)
      if (c.kind === 'data') {
        const schema = game.types && Object.hasOwn(game.types, c.id) ? game.types[c.id] : undefined
        if (!schema) throw new CompositionError([...source, 'id'], '알 수 없는 컴포넌트 타입 ' + c.id)
        const resolved = fieldsOf(c.id, schema)
        if (c.port) {
          if (schema.type !== 'number' && schema.type !== 'integer')
            throw new CompositionError([...source, 'port'], '수치 포트에는 단일 숫자 타입이 필요합니다.')
          checkPort({ ...c, schema }, source, registerClock)
          if (schema.unit) checkUnit(schema.unit, c.port.range.unit, [...source, 'port', 'range'])
          const value = resolved.fields[0].initial
          if (value !== undefined) checkWithin(value, c.port.range, source)
          published.set(name, c.port)
        }
        for (const { type, value, ...origin } of resolved.stored) {
          charge(origin.definition)
          const key = keyOf(origin.ref)
          sources.set(key, { ...origin, schema: type })
          stored.set(key, { type, value })
        }
        for (const check of resolved.checks) invariants.push({ ...check, entity: entity.id })
        for (const { type, initial, ...origin } of resolved.fields) {
          charge(origin.definition)
          const key = keyOf(origin.ref)
          sources.set(key, { ...origin, schema: type, ...(initial !== undefined && { initial }) })
          types.set(key, type)
          allocate(entity.id, columnOf(origin.ref), origin.definition, initial, type.computed)
          if (type.computed === undefined && !type.immutable) writable.add(key)
        }
        continue
      }
      if (c.port) {
        checkPort(c, source, registerClock)
        published.set(name, c.port)
      }
      if (c.kind === 'derive') allocate(entity.id, c.id, source, undefined, c.value)
      else allocate(entity.id, c.id, source, c.initial)
      sources.set(name, {
        ref: { kind: 'ref', entity: entity.id, component: c.id },
        definition: source,
        placement: path,
        inputs: c.kind === 'component' ? [[...source, 'initial']] : [],
        bases: [entity.id],
        schema: {
          type: 'number',
          ...(c.kind === 'derive' ? { computed: c.value } : c.bounds),
          ...(c.port && { unit: c.port.range.unit }),
        },
        ...(c.kind === 'component' && { initial: c.initial }),
      })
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
    for (const [j, { id, to, fields }] of (entity.relations ?? []).entries())
      relations.push({
        from: entity.id,
        relation: id,
        to,
        ...(fields && { fields }),
        path: [...path, 'relations', j],
      })
  }
  const dataScope = { entities, members, catalog }
  for (const [id, type] of Object.entries(game.types ?? {})) checkType(dataScope, type, ['types', id])
  for (const [key, field] of stored) {
    const origin = sources.get(key)!
    for (const path of origin.inputs.slice(0, -1))
      checkedData(dataScope, field.type, descend(game, path) as DataValue, path)
    field.value = checkedData(
      dataScope,
      field.type,
      field.value,
      origin.inputs.at(-1) ?? origin.definition,
    )
    if (field.value !== undefined) origin.initial = field.value
  }
  for (const [component, ids] of storage) {
    layout.push({ component, offset: names.length, entities: ids })
    for (const id of ids) {
      const name = id + '.' + component
      slots.set(name, names.length)
      names.push(name)
    }
  }
  for (const { from, to, path } of relations)
    if (!entities.has(to)) {
      // During the source survey, report a dangling endpoint once at its
      // declaration, even when several effects refer to the same edge.
      for (const edge of relations) links.set(edge.from + '.' + edge.relation, edge.to)
      throw referenceError(game, bindings, from, path, 'relation', { member: 'to', subject: to })
    }
  const relationships = linkRelations(game, dataScope, relations, links, stored)
  const initial = new Float64Array(slots.size)
  const dimensional = [...types.values()].some((t) => t.unit)
  const checks: ((ctx: Context) => void)[] = []
  const bounds = names.map((name) => constraints.get(name))
  function scope(entity: string, source: Path, input: boolean | readonly EventField[] = false) {
    const reads = new Set<string>()
    const writes = new Set<string>()
    const previousReads = new Set<string>()
    const relationReads = new Set<string>()
    const emits = new Set<string>()
    const failures: RuleInfo['failures'] = []
    const handlers: RuleInfo['handlers'] = []
    const reported: NonNullable<RuleInfo['reported']> = []
    const declarations: NonNullable<RuleInfo['bindings']> = []
    const lexical: typeof declarations = []
    let activeHandler: Path | undefined
    function locate(node: Location, path: Path, write = false) {
      if (node.kind === 'related') relationReads.add(node.relation)
      const slot = resolveSlot(bindings, entity, node, write)
      if (typeof slot !== 'number')
        throw referenceError(
          game,
          bindings,
          entity,
          write ? [...path, 'target'] : path,
          write ? 'write' : 'read',
          slot,
        )
      if (write) writes.add(names[slot])
      return slot
    }
    const units = dimensional && dimensions((ref, path) => types.get(names[locate(ref, path)])?.unit)
    function calculate(reads: Set<string>) {
      const calculationPlan = calculation<Context>({
        folded,
        settings,
        optimized,
        detail: capture.level !== 'off',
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
        count(node, path) {
          const size = relationships.aggregate(node, entity, path)
          relationReads.add(node.relation)
          return () => size
        },
        read(node, path) {
          const slot = locate(node, path)
          reads.add(names[slot])
          if (capture.level !== 'off') {
            const source = names[slot]
            return (ctx) => {
              const value = ctx.values[slot]
              ctx.recorder?.note({ kind: 'read', source, value }, path)
              return value
            }
          }
          return (ctx) => ctx.values[slot]
        },
      })
      function checkDimension(node: Expression, path: Path, name?: string) {
        if (units) {
          const actual = units.infer(node, path)
          const expected = name && types.get(name)?.unit
          if (actual && expected) checkUnit(actual, expected, path)
        }
      }
      function expression(node: Expression, path: Path = [...source, 'value'], target?: string) {
        const compute = calculationPlan.expression(node, path)
        checkDimension(node, path, target)
        return compute
      }
      function assignment(node: { value: Expression; target: Location }, path: Path) {
        const at = [...path, 'value']
        const value = calculationPlan.expression(node.value, at)
        const slot = locate(node.target, path, true)
        checkDimension(node.value, at, names[slot])
        return { value, slot }
      }
      function condition(node: Condition, path: Path = [...source, 'trigger']) {
        const test = calculationPlan.condition(node, path)
        if (units) units.predicate(node, path)
        return test
      }
      return { expression, condition, assignment }
    }
    const { expression, condition, assignment } = calculate(reads)
    let observations: { reads: Set<string>; expression: typeof expression } | undefined
    function explain({ code, details }: Reason, path: Path) {
      if (!details) return { code }
      if (!observations) {
        const reads = new Set<string>()
        observations = { reads, expression: calculate(reads).expression }
      }
      return bindReason({ code, details }, path, observations.expression)
    }
    function bound(node: Expression | Random, path: Path): Compute | Draw {
      if (typeof node === 'number' || node.kind !== 'random') return expression(node, path)
      const { min, max, integer = false } = node
      if (typeof min !== 'number' || typeof max !== 'number')
        failures.push({ code: 'random.range', path })
      else if (!validRange(min, max, integer))
        throw new CompositionError(path, '난수의 범위가 올바르지 않습니다.', 'random.range')
      const at = { min: [...path, 'min'], max: [...path, 'max'] }
      if (units) {
        const low = units.infer(min, at.min),
          high = units.infer(max, at.max)
        if (low && high) checkUnit(high, low, at.max)
      }
      return { min: expression(min, at.min), max: expression(max, at.max), integer, path }
    }
    function instructions(nodes: Effect[], parent: Path = source): Instruction[] {
      return nodes.map((node, i) => instruction(node, [...parent, 'effects', i]))
    }
    function instruction(node: Effect, path: Path): Instruction {
      charge(path)
      switch (node.kind) {
        case 'invoke':
          return missingFunction(node, path)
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
          const value = bound(node.value, [...path, 'value'])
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
          const { slot, value } = assignment(node, path)
          const name = names[slot]
          if (node.kind === 'increment') previousReads.add(name)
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
      previousReads,
      relationReads,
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
      condition,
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
  function schedule(action: Action, trigger: Trigger) {
    const { entity, fields } = action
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
    }
  }
  function register(entity: string, id: string, path: Path, rule: Rule) {
    if (rule.id) {
      if (namedRules.has(id)) throw new CompositionError([...path, 'id'], '중복 규칙 ' + id)
      namedRules.add(id)
    }
    const hit = cache?.get(id, path, rule, work)
    if (hit) {
      work -= hit.cost
      folded.expressions += hit.expressions
      folded.predicates += hit.predicates
      optimized.pruned += hit.pruned
      optimized.reused += hit.reused
      optimized.fused += hit.fused
      for (const operation of hit.operations) operations.push(operation)
      actions.set(id, hit.action)
      schedule(hit.action, rule.trigger)
      rules.push(hit.info)
      return
    }
    const startWork = work,
      startOperations = operations.length
    const expressions = folded.expressions,
      predicates = folded.predicates
    const pruned = optimized.pruned,
      reused = optimized.reused,
      fused = optimized.fused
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
      case 'event':
      case 'at':
      case 'every':
      case 'frequency':
        schedule(action, trigger)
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
    // A read-modify-write consumes the previous value. It is a read for
    // access control, but does not add a self-edge to the reactive graph.
    for (const name of compiler.previousReads) compiler.reads.add(name)
    const detailReads = compiler.detailReads
    if (detailReads) for (const name of detailReads) compiler.reads.add(name)
    if (rule.access) {
      const declared = rule.access
      for (const key of compiler.relationReads)
        if (!declared.relations?.includes(key))
          throw new CompositionError(
            [...path, 'access', 'relations'],
            '선언하지 않은 관계 접근 ' + key,
            'rule.access',
            'compile',
            { entity, access: 'relations', key },
          )
      for (const access of ['reads', 'writes', 'emits'] as const) {
        const allowed = new Set(
          access === 'emits'
            ? declared.emits
            : declared[access].map(
                (ref, i) => names[compiler.locate(ref, [...path, 'access', access, i])],
              ),
        )
        for (const key of compiler[access])
          if (!allowed.has(key))
            throw new CompositionError(
              [...path, 'access', access],
              '선언하지 않은 접근 ' + key,
              'rule.access',
              'compile',
              { entity, access, key },
            )
      }
    }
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
      ...(compiler.relationReads.size && { relationReads: [...compiler.relationReads] }),
      ...(detailReads?.size && { detailReads: [...detailReads] }),
      ...(watches && { watches }),
      writes: [...compiler.writes],
      emits: [...compiler.emits],
      failures: compiler.failures,
      handlers: compiler.handlers,
      ...(compiler.reported.length && { reported: compiler.reported }),
      ...(compiler.declarations.length && { bindings: compiler.declarations }),
    })
    cache?.put({
      action,
      rule,
      info: rules[rules.length - 1],
      cost: startWork - work,
      expressions: folded.expressions - expressions,
      predicates: folded.predicates - predicates,
      pruned: optimized.pruned - pruned,
      reused: optimized.reused - reused,
      fused: optimized.fused - fused,
      operations: operations.slice(startOperations),
    })
  }
  const initialize = new Map<string, Compute>()
  const dependencies = new Map<string, string[]>()
  for (const [name, cell] of cells) {
    const slot = slots.get(name)!
    const type = types.get(name)
    if (type) {
      const path = paths.get(name)!
      if (type.initialize !== undefined) {
        const compiler = scope(cell.entity, path)
        const compute = compiler.expression(type.initialize, [...path, 'initialize'], name)
        const inputs = [...compiler.reads]
        if (inputs.some((key) => key === clock || cells.get(key)?.computed !== undefined))
          throw new CompositionError(
            [...path, 'initialize'],
            '초기화는 다른 저장 필드만 참조할 수 있습니다.',
          )
        if (cell.initial === undefined) {
          dependencies.set(name, inputs)
          initialize.set(name, compute)
        }
      }
      checks.push((ctx) => {
        if (!validNumber(type, ctx.values[slot]))
          throw new EngineFault(
            issue('field.range', {
              kind: 'rejection',
              path,
              context: { target: name, actual: ctx.values[slot] },
            }),
          )
      })
    }
    if (cell.computed === undefined) initial[slot] = cell.initial ?? 0
    else {
      const path = paths.get(name)!
      const compiler = scope(cell.entity, path)
      const compute = compiler.expression(cell.computed, [...path, type ? 'computed' : 'value'], name)
      if (compiler.failures.length) derivedFailures.set(slot, compiler.failures)
      graph.set(name, [...compiler.reads])
      reactions.set(name, { kind: 'derive', slot, compute })
    }
  }
  for (const [name, reads] of dependencies)
    dependencies.set(
      name,
      reads.filter((key) => initialize.has(key)),
    )
  let initializers: { name: string; slot: number; compute: Compute }[]
  try {
    initializers = executionOrder(dependencies).map((name) => ({
      name,
      slot: slots.get(name)!,
      compute: initialize.get(name)!,
    }))
  } catch (error) {
    if (error instanceof DependencyCycle)
      throw new CompositionError(paths.get(error.cycle[0])!, error.message, 'field.cycle')
    throw error
  }
  for (const { entity, condition, path } of invariants) {
    const compiler = scope(entity, path)
    const start = operations.length
    const test = compiler.condition(condition, path)
    const reads = [...compiler.reads]
    const context = { entity, reads, sources: reads.flatMap((name) => sources.get(name)?.inputs ?? []) }
    if (
      !compiler.relationReads.size &&
      operations.length === start &&
      reads.every((key) => cells.get(key)?.initial !== undefined) &&
      !test({ tick: 0, values: initial, payload: 0 })
    )
      throw new CompositionError(
        path,
        '초기값이 제약을 위반합니다. ' + entity,
        'component.constraint',
        'compile',
        context,
      )
    checks.push((ctx) => {
      if (!test(ctx))
        throw new EngineFault(issue('component.constraint', { kind: 'rejection', path, context }))
    })
  }
  for (const [i, entity] of game.entities.entries()) {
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

  const queries = new Map<string, (ctx: Context) => string[]>()
  for (const [i, query] of (game.queries ?? []).entries()) {
    const path = ['queries', i]
    if (queries.has(query.id)) throw new CompositionError([...path, 'id'], '중복 질의 ' + query.id)
    for (const [j, role] of (query.include ?? []).entries())
      if (!relationships.types.has(role) && !relationships.inverse.has(role))
        throw new CompositionError([...path, 'include', j], '알 수 없는 관계입니다.', 'query.reference')
    const network =
      query.traverse && new Set(relationships.traverse(query.traverse.start, query.traverse.relation))
    const rows = (columns.get(query.requires[0]) ?? []).filter(
      (id) => (!network || network.has(id)) && matchesRow(bindings, id, query.requires),
    )
    const { within } = query
    function checkAxis(type: NumericType | undefined, at: Path) {
      if (!within) return
      if (type?.space !== within.space)
        throw new CompositionError(at, '좌표계가 다릅니다.', 'query.space')
      if (!type.unit) throw new CompositionError(at, '좌표 단위가 필요합니다.', 'unit.missing')
      checkUnit(type.unit, within.unit, at)
    }
    if (within && within.center.length !== within.coordinates.length)
      throw new CompositionError(
        [...path, 'within', 'center'],
        '좌표의 차원이 다릅니다.',
        'query.dimension',
      )
    if (!rows.length) {
      // Named queries can temporarily have no matching entities. Validate
      // static type references without inventing an instance to evaluate.
      const syntax = accessWalker({
        read(ref, at) {
          if (ref.kind === 'related') return
          if (ref.entity && !slots.has(keyOf(ref)))
            throw new CompositionError(at, '알 수 없는 질의 대상입니다.', 'query.reference')
          if (!Object.hasOwn(game.types ?? {}, ref.component)) {
            if (columns.has(ref.component) && !ref.path) return
            throw new CompositionError(
              [...at, 'component'],
              '알 수 없는 컴포넌트입니다.',
              'query.reference',
            )
          }
          const { type, token } = fieldAt(game.types![ref.component], ref.path)
          if (!type || !isNumeric(type))
            throw new CompositionError(
              token < 0 ? [...at, 'component'] : [...at, 'path', token],
              '질의에 필요한 숫자 필드가 없습니다.',
              'query.field',
            )
        },
        write() {},
        unbound,
        relation: relationships.filter,
      })
      if (query.where) syntax.inspect(query.where, [...path, 'where'])
      query.orderBy?.forEach(({ value }, j) => syntax.inspect(value, [...path, 'orderBy', j, 'value']))
      within?.coordinates.forEach((ref, j) => {
        const at = [...path, 'within', 'coordinates', j]
        syntax.inspect(ref, at)
        const { type } = fieldAt(game.types?.[ref.component], ref.path)
        checkAxis(type && isNumeric(type) ? type : undefined, at)
      })
    }
    const candidates = rows.map((id) => {
      charge(path)
      const compiler = scope(id, path)
      const test = query.where && compiler.condition(query.where, [...path, 'where'])
      const keys = query.orderBy?.map(({ value }, j) =>
        compiler.expression(value, [...path, 'orderBy', j, 'value']),
      )
      if (!within) return { id, test, keys }
      const axes = within.coordinates.map((ref, j) => {
        const at = [...path, 'within', 'coordinates', j]
        const slot = compiler.locate(ref, at)
        checkAxis(types.get(names[slot]), at)
        return slot
      })
      return {
        id,
        keys,
        test: (ctx: Context) =>
          (!test || test(ctx)) &&
          Math.hypot(...axes.map((slot, j) => ctx.values[slot] - within.center[j])) <= within.radius,
      }
    })
    queries.set(query.id, (ctx) =>
      candidates
        .filter((row) => !row.test || row.test(ctx))
        .map((row) => ({ id: row.id, values: row.keys?.map((key) => key(ctx)) ?? [] }))
        .sort((a, b) => {
          for (const [j, value] of a.values.entries())
            if (value !== b.values[j])
              return (value - b.values[j]) * (query.orderBy![j].direction === 'asc' ? 1 : -1)
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
        })
        .slice(0, query.limit)
        .map((row) => row.id),
    )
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
        draws(op) ||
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
  const fieldTable = new Map<string, FieldDescription[]>()
  const storedOwners = new Map<string, string[]>()
  for (const [name, field] of sources) {
    const owner = field.ref.entity!
    const fields = fieldTable.get(owner) ?? []
    fields.push(field)
    fieldTable.set(owner, fields)
    if (stored.has(name)) {
      const column = columnOf(field.ref)
      const owners = storedOwners.get(column) ?? []
      owners.push(owner)
      storedOwners.set(column, owners)
    }
  }
  const description: GameGraph = {
    folded,
    archetypes: [...shapes.values()],
    operations,
    columns: layout,
    ...(storedOwners.size && {
      stored: Array.from(storedOwners, ([component, entities]) => ({ component, entities })),
    }),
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
  contracts.set(ir, published)
  return {
    ir,
    program: game,
    members,
    columns,
    sources,
    fieldTable,
    initializers,
    queries,
    stored,
    dataScope,
    relationships,
    missingComponents(event: string, target: string) {
      if (!entities.has(target)) return []
      return game.systems
        .filter((s) => s.rules.some((r) => r.trigger.kind === 'event' && r.trigger.name === event))
        .flatMap((system) => system.query.filter((id) => !members.has(target + '.' + id)))
    },
    validate(ctx: Context) {
      for (const check of checks) check(ctx)
    },
    registry,
    actions,
    description,
    settings,
    optimized,
    collection: capture,
    tracePaths: capture.level === 'detail' ? paths : undefined,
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
