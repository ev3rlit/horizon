import { validRange } from '../random.js'
import { optimizationSettings, type OptimizationSettings } from './optimization.js'
import { collection, type Collection, type Recorder } from './telemetry.js'
import type { RuleCache } from './incremental.js'
import { gameWorkBudget } from './game-tree.js'
import { linkRelations, type Edge, type Relationships } from './relations.js'
import { openCatalogs } from '../game-data/catalog.js'
import { checkedData, checkType } from './data.js'
import { descend, freeze, sameData } from '../declarations.js'
import { EngineFault, errorDetails, issue, type EngineIssue, type ErrorSelector } from '../result.js'
import { matchesRow, resolveSlot, referenceError } from './references.js'
import { accessWalker } from './access.js'
import { expandFunctions, relocate } from './function-link.js'
import { bindReason, type BoundReason } from './reason.js'
import { checkUnit, checkWithin } from '../units/range.js'
import type { Unit } from '../units/catalog.js'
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
import {
  assign,
  include,
  inRow,
  insert,
  locate as locatePaths,
  lowerBound,
  rowPath,
  Overlay,
  type Journal,
  type MemberTable,
  type Members,
  type Table,
} from './tables.js'
import type { Algebra, OperationSite } from './algebra-core.js'
import { isStandard } from './algebra-ids.js'
import type {
  Bounds,
  Expression,
  Condition,
  Count,
  NumericType,
  DataValue,
  StoredType,
  Effect,
  EffectPolicy,
  Entity,
  ValueType,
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
  /** The operands of the rule that is being evaluated. */
  links: readonly number[]
  tick: number
  payload: EventValue
  caught?: EngineIssue
  locals?: LocalValue
}
type Compute = (context: Context) => number
type Predicate = (context: Context) => boolean
type Handler = ErrorSelector & { body: Instruction[] }
export type Instruction = { path: Path } & (
  | ({ kind: 'ensure'; test: Predicate } & BoundReason<Context>)
  | ({ kind: 'reject' | 'fail' } & BoundReason<Context>)
  | { kind: 'atomic'; body: Instruction[] }
  | { kind: 'withValue'; value: Compute | Draw; body: Instruction[] }
  | { kind: 'recover'; body: Instruction[]; handlers: Handler[] }
  | { kind: 'set' | 'increment'; operand: number; value: Compute }
  | {
      kind: 'boost'
      operand: number
      value: Compute
      duration: number
      pulse: boolean
      policy?: EffectPolicy
    }
  | { kind: 'dispel' | 'cancel'; operand: number; id: string }
  | { kind: 'emit'; name: string; value: Compute }
  | { kind: 'wait'; duration: number }
  | { kind: 'sequence'; stages: Instruction[][] }
  | { kind: 'parallel'; body: Instruction[]; staged: boolean }
  | { kind: 'chance'; probability: number; body: Instruction[] }
  | { kind: 'guard'; test: Predicate; body: Instruction[] }
)
/** Bounds are read before the draw, so an invalid range consumes nothing. */
export type Draw = { min: Compute; max: Compute; integer: boolean; path: Path }
export const draws = (op: Instruction) =>
  op.kind === 'chance' || (op.kind === 'withValue' && typeof op.value === 'object')
/** Walk compiled instructions without evaluating expressions or host code. */
export function* instructionsIn(body: readonly Instruction[]): Generator<Instruction> {
  for (const op of body) {
    yield op
    if ('body' in op) yield* instructionsIn(op.body)
    if (op.kind === 'recover') for (const handler of op.handlers) yield* instructionsIn(handler.body)
    if (op.kind === 'sequence') for (const stage of op.stages) yield* instructionsIn(stage)
  }
}

const fieldsOf = (trigger: Trigger) =>
  trigger.kind === 'event' ? trigger.fields : trigger.kind === 'changed' ? changeFields : undefined
/** Columns that a rule moves with the clock. */
export function pulsedSlots({ instructions, links }: Action) {
  const slots: number[] = []
  for (const op of instructionsIn(instructions))
    if (op.kind === 'boost' && op.pulse) slots.push(links[op.operand])
  return slots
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
  /** Declaration order across the whole game. Ties at one tick run in it. */
  order: number
  event?: string
  path: Path
  /** Shared by every row that runs the same program. */
  instructions: Instruction[]
  /** Slot of each operand of the program, or the size of a counted relation. */
  links: readonly number[]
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
export type RuleInfo = {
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
/** Check linked reads and writes, including implicit reads made by increment. */
export function rowLocal(rule: RuleInfo) {
  const own = (key: string) => key.startsWith(rule.entity + '.')
  return (
    rule.trigger.kind === 'event' &&
    !rule.emits.length &&
    !rule.handlers.length &&
    rule.failures.every((f) => f.code === 'math.nonFinite') &&
    rule.writes.every(own) &&
    rule.reads.every(own)
  )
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
export const bindPorts = (ir: Game, ports: ReadonlyMap<string, PortContract>) => {
  contracts.set(ir, ports)
}

/** What one entity contributed to the plan. An edit withdraws exactly this. */
export type Row = {
  /** Never reused. Serial order is document order. */
  readonly serial: number
  /** As the author wrote it. Edits and saves use this form. */
  readonly source: Entity
  /** With every function call expanded. Only the linker reads this form. */
  readonly entity: Entity
  readonly path: Path
  components: string[]
  /** Numeric columns in declaration order, with their slots. */
  cells: string[]
  slots: number[]
  stored: string[]
  fields: FieldDescription[]
  invariants: { condition: Condition; path: Path }[]
  edges: Edge[]
  steps: number[]
  rules: RuleInfo[]
  timers: Schedule[]
  systems: number[]
  /** Other rows whose slots or link counts this row was compiled against. */
  foreign?: Set<string>
  counted?: Set<string>
  policies?: string[]
  cost: number
}
type Routes = {
  broadcast?: Action[]
  targets: Table<string, Action[]>
  /** Rows that react to the event. An event without any is unknown. */
  rows: number
  fields: Action['fields']
}
export type Alarm = { order: number; path: Path }
type Check = { serial: number; run: (ctx: Context) => void }
type Candidate = { id: string; test?: Predicate; keys?: Compute[] }
export type NamedQuery = {
  definition: NonNullable<Game['queries']>[number]
  path: Path
  network?: Set<string>
  candidates: Map<string, Candidate>
}
type Access = Set<string | number>
type Operand = { node: Location | Count; write: boolean; unit?: Unit }
/** One rule compiled without its row. Expressions and instructions name an
 * operand by number, and each row supplies the slots behind those numbers. */
type Program = {
  operands: Operand[]
  /** Units were compared while compiling. */
  dimensional: boolean
  instructions: Instruction[]
  test?: Predicate
  /** The operand a deadline or change trigger observes. */
  observed?: number
  transactions: Extract<Instruction, { kind: 'atomic' }>[]
  pulses: number[]
  policies: { operand: number; policy: EffectPolicy }[]
  inputs: Access
  reads: Access
  detailReads?: Access
  watches?: Access
  writes: Access
  emits: string[]
  relationReads: string[]
  failures: RuleInfo['failures']
  handlers: RuleInfo['handlers']
  reported: NonNullable<RuleInfo['reported']>
  declarations: NonNullable<RuleInfo['bindings']>
  operations: OperationSite[]
  cost: number
  expressions: number
  predicates: number
  pruned: number
  reused: number
  fused: number
}
type Bound = {
  program: Program
  links: number[]
  foreign?: ReadonlySet<string>
  counted?: ReadonlySet<string>
}
type Cell = { entity: string; initial?: number; computed?: Expression }

/** Every mutable part of a plan. A full link fills plain tables. A revision
 * lays its own overlay above them, so plans can share everything else. */
export type Store = {
  work: number
  serial: number
  /** Every declaration fits one order number, so later rows can be inserted. */
  compact: boolean
  rows: Table<string, Row>
  list: Row[]
  members: MemberTable<string>
  columns: Map<string, string[]>
  sources: Table<string, FieldDescription>
  stored: Table<string, { type: StoredType; value?: DataValue }>
  /** Stored fields that can name an entity. A removal checks them again. */
  references: Set<string>
  types: Table<string, NumericType>
  cells: Table<string, Cell>
  paths: Table<string, Path>
  writable: MemberTable<string>
  constraints: Table<string, Bounds>
  published: Map<string, PortContract>
  slots: Table<string, number>
  names: string[]
  bounds: (Bounds | undefined)[]
  initial: Float64Array
  journal?: Journal
  actions: Table<string, Action>
  policies: Table<string, EffectPolicy>
  namedRules: MemberTable<string>
  links: Table<string, string>
  events: Map<string, Routes>
  /** Rules armed by a column, in declaration order. */
  deadlines: Map<number, Alarm[]>
  observedChanges: Map<number, number>
  /** Declared ranges first, then constraints, each in document order. */
  ranges: Check[]
  limits: Check[]
  queries: NamedQuery[]
  dimensional: boolean
  /** Checked once at each declaration, before any row uses it. */
  rates: WeakMap<Trigger, Frequency>
  /** Programs of system rules, by declaration. */
  programs: WeakMap<Rule, Program>
  registerClock: ReturnType<typeof portClocks>
  declareEvent: ReturnType<typeof eventContracts>
}
function emptyStore(game: Game): Store {
  return {
    work: gameWorkBudget(game.entities.length),
    serial: 0,
    compact:
      game.systems.length + systemGroup <= groupLimit &&
      game.systems.every((system) => system.rules.length <= indexLimit) &&
      game.entities.every(fitsOrder),
    rows: new Map(),
    list: [],
    members: new Set(),
    columns: new Map(),
    sources: new Map(),
    stored: new Map(),
    references: new Set(),
    types: new Map(),
    cells: new Map(),
    paths: new Map(),
    writable: new Set(),
    constraints: new Map(),
    published: new Map(),
    slots: new Map(),
    names: [],
    bounds: [],
    initial: new Float64Array(0),
    actions: new Map(),
    policies: new Map(),
    namedRules: new Set(),
    links: new Map(),
    events: new Map(),
    deadlines: new Map(),
    observedChanges: new Map(),
    ranges: [],
    limits: [],
    queries: [],
    dimensional: false,
    rates: new WeakMap(),
    programs: new WeakMap(),
    registerClock: portClocks(),
    declareEvent: eventContracts(),
  }
}

// One number per declaration: group, then row, then position within the row.
// It stays below 2^52, where a scheduler can still append its suspended work.
export const rowLimit = 2 ** 30,
  indexLimit = 2 ** 11
const groupLimit = 2 ** 11
export const maxOrder = 2 ** 52
export const orderOf = (group: number, serial: number, index: number) =>
  (group * rowLimit + serial) * indexLimit + index
const entityGroup = 1,
  systemGroup = 2
/** A larger declaration still links. Its edits relink the whole game. */
export const fitsOrder = (entity: Entity) => entity.rules.length <= indexLimit

export function namesEntity(type: ValueType): boolean {
  switch (type.type) {
    case 'entity':
      return true
    case 'array':
      return namesEntity(type.element)
    case 'map':
      return namesEntity(type.key) || namesEntity(type.value)
    case 'struct':
      return Object.values(type.fields).some(namesEntity)
    default:
      return false
  }
}

export type LinkOptions = {
  registry: Algebra
  settings: OptimizationSettings
  capture: Collection
  cache?: RuleCache
}
export type Linker = ReturnType<typeof linker>

/** Passes over a set of rows. A full link runs each of them once for every
 * row. A revision runs the same passes for the rows an edit touched. */
export function linker(game: Game, store: Store, { registry, settings, capture, cache }: LinkOptions) {
  const optimized = { pruned: 0, reused: 0, fused: 0 }
  const folded = { expressions: 0, predicates: 0 }
  const operations: OperationSite[] = []
  const rules: RuleInfo[] = []
  const transactions: { path: Path; body: Instruction[]; links: readonly number[] }[] = []
  /** Declared inputs of the rows being linked. Inputs that a rule feeds into
   * an already linked row are kept apart. */
  const graph = new Map<string, string[]>([[clock, []]])
  const feeds: { name: string; input: string }[] = []
  const reactions = new Map<string, Reaction>()
  const derivedFailures = new Map<number, RuleInfo['failures']>()
  const templates = templatesOf(game)
  const catalog = game.catalog && openCatalogs(game.catalog)
  const {
    rows,
    members,
    columns,
    sources,
    stored,
    references,
    types,
    cells,
    paths,
    writable,
    constraints,
    published,
    slots,
    names,
    actions,
    policies,
    namedRules,
    links,
    events,
    deadlines,
    observedChanges,
    journal,
  } = store
  const entities: Members<string> = { has: (id) => rows.has(id) }
  const dataScope = { entities, members, catalog }
  const bindings = { entities, links, writable, slots, columns, members, definitions: game.types }
  function charge(path: Path) {
    if (--store.work < 0) throw new CompositionError(path, '실행 계획의 크기 한도를 초과했습니다.')
  }
  function feed(name: string, input: string) {
    const inputs = graph.get(name)
    if (inputs) inputs.push(input)
    else feeds.push({ name, input })
  }
  function allocate(row: Row, column: string, path: Path, initial?: number, computed?: Expression) {
    const name = row.entity.id + '.' + column
    cells.set(name, { entity: row.entity.id, initial, computed })
    paths.set(name, path)
    graph.set(name, [])
    row.cells.push(name)
  }

  /** Expand one placement. Slots do not exist yet. */
  function survey(entity: Entity, serial: number, source = entity): Row {
    const budget = store.work
    const path = rowPath(serial)
    if (rows.has(entity.id)) throw new CompositionError([...path, 'id'], '중복 엔티티 ' + entity.id)
    const row: Row = {
      serial,
      source,
      entity,
      path,
      components: [],
      cells: [],
      slots: [],
      stored: [],
      fields: [],
      invariants: [],
      edges: [],
      steps: [],
      rules: [],
      timers: [],
      systems: [],
      cost: 0,
    }
    rows.set(entity.id, row)
    function describe(name: string, field: FieldDescription) {
      sources.set(name, field)
      row.fields.push(field)
    }
    const { components: parts, fieldsOf } = placementOf(templates, entity, path)
    for (const [j, c] of parts.entries()) {
      const name = entity.id + '.' + c.id
      const source = [...path, 'components', j]
      if (members.has(name)) throw new CompositionError([...source, 'id'], '중복 컴포넌트 ' + name)
      members.add(name)
      row.components.push(c.id)
      if (c.kind === 'data') {
        const schema = game.types && Object.hasOwn(game.types, c.id) ? game.types[c.id] : undefined
        if (!schema) throw new CompositionError([...source, 'id'], '알 수 없는 컴포넌트 타입 ' + c.id)
        const resolved = fieldsOf(c.id, schema)
        if (c.port) {
          if (schema.type !== 'number' && schema.type !== 'integer')
            throw new CompositionError([...source, 'port'], '수치 포트에는 단일 숫자 타입이 필요합니다.')
          checkPort({ ...c, schema }, source, store.registerClock)
          if (schema.unit) checkUnit(schema.unit, c.port.range.unit, [...source, 'port', 'range'])
          const value = resolved.fields[0].initial
          if (value !== undefined) checkWithin(value, c.port.range, source)
          assign(published, name, c.port, journal)
        }
        for (const { type, value, ...origin } of resolved.stored) {
          charge(origin.definition)
          const key = keyOf(origin.ref)
          describe(key, { ...origin, schema: type })
          stored.set(key, { type, value })
          row.stored.push(key)
          if (namesEntity(type)) include(references, key, journal)
        }
        for (const check of resolved.checks) row.invariants.push(check)
        for (const { type, initial, ...origin } of resolved.fields) {
          charge(origin.definition)
          const key = keyOf(origin.ref)
          describe(key, { ...origin, schema: type, ...(initial !== undefined && { initial }) })
          types.set(key, type)
          if (type.unit) store.dimensional = true
          allocate(row, columnOf(origin.ref), origin.definition, initial, type.computed)
          if (type.computed === undefined && !type.immutable) writable.add(key)
        }
        continue
      }
      if (c.port) {
        checkPort(c, source, store.registerClock)
        assign(published, name, c.port, journal)
      }
      if (c.kind === 'derive') allocate(row, c.id, source, undefined, c.value)
      else allocate(row, c.id, source, c.initial)
      describe(name, {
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
      row.edges.push({
        from: entity.id,
        relation: id,
        to,
        ...(fields && { fields }),
        path: [...path, 'relations', j],
      })
    row.cost = budget - store.work
    return row
  }
  function checkTypes() {
    for (const [id, type] of Object.entries(game.types ?? {})) checkType(dataScope, type, ['types', id])
  }
  function resolveStored(key: string) {
    const field = stored.get(key)!
    const origin = sources.get(key)!
    for (const path of origin.inputs.slice(0, -1))
      checkedData(
        dataScope,
        field.type,
        (inRow(path)
          ? descend(rows.get(origin.ref.entity!)!.entity, path.slice(2))
          : descend(game, path)) as DataValue,
        path,
      )
    field.value = checkedData(
      dataScope,
      field.type,
      field.value,
      origin.inputs.at(-1) ?? origin.definition,
    )
    if (field.value !== undefined) origin.initial = field.value
  }
  function place(row: Row, name: string, slot: number) {
    slots.set(name, slot)
    names[slot] = name
    store.bounds[slot] = constraints.get(name)
    row.slots.push(slot)
  }
  let relationships!: Relationships
  /** Sources that a row reads. A program knows them by operand number. */
  const named = (access: Access, links: readonly number[] = []) => [
    ...new Set(Array.from(access, (key) => (typeof key === 'number' ? names[links[key]] : key))),
  ]
  /** Record a policy, unless the same effect already has another one. */
  function use(row: Row, name: string, policy: EffectPolicy, commit = true) {
    const key = name + '#' + policy.id
    const prev = policies.get(key)
    if (prev && JSON.stringify(prev) !== JSON.stringify(policy)) return false
    if (!commit) return true
    if (!prev) policies.set(key, policy)
    if (!row.policies?.includes(key)) (row.policies ??= []).push(key)
    return true
  }
  /** Compile against one row. `operands` collects what a program needs from
   * any other row. Without it, expressions read the slots of this row. */
  function scope(
    row: Row,
    source: Path,
    input: boolean | readonly EventField[] = false,
    operands?: Operand[],
  ) {
    const entity = row.entity.id
    let foreign: Set<string> | undefined, counted: Set<string> | undefined
    const reads: Access = new Set()
    const writes: Access = new Set()
    const previousReads: Access = new Set()
    const links: number[] = []
    const transactions: Program['transactions'] = []
    const pulses: Program['pulses'] = []
    const applied: Program['policies'] = []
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
      const owner = cells.get(names[slot])!.entity
      if (owner !== entity) {
        ;(foreign ??= new Set()).add(owner)
        ;(row.foreign ??= new Set()).add(owner)
      }
      return slot
    }
    function operand(node: Location, path: Path, write = false) {
      const slot = locate(node, path, write)
      if (!operands) return { slot, key: names[slot], index: -1 }
      const index = links.push(slot) - 1
      operands.push({ node, write, unit: types.get(names[slot])?.unit })
      return { slot, key: index, index }
    }
    const units =
      store.dimensional && dimensions((ref, path) => types.get(names[locate(ref, path)])?.unit)
    function calculate(reads: Access) {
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
          ;(counted ??= new Set()).add(node.entity ?? entity)
          ;(row.counted ??= new Set()).add(node.entity ?? entity)
          relationReads.add(node.relation)
          if (!operands) return () => size
          const index = links.push(size) - 1
          operands.push({ node, write: false })
          return (ctx) => ctx.links[index]
        },
        read(node, path) {
          const { slot, key, index } = operand(node, path)
          reads.add(key)
          if (capture.level !== 'off') {
            const source = names[slot]
            return (ctx) => {
              const value = ctx.values[slot]
              ctx.recorder?.note({ kind: 'read', source, value }, path)
              return value
            }
          }
          if (operands) return (ctx) => ctx.values[ctx.links[index]]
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
        const { slot, key, index } = operand(node.target, path, true)
        writes.add(key)
        checkDimension(node.value, at, names[slot])
        return { value, slot, key, operand: index }
      }
      function condition(node: Condition, path: Path = [...source, 'trigger']) {
        const test = calculationPlan.condition(node, path)
        if (units) units.predicate(node, path)
        return test
      }
      return { expression, condition, assignment }
    }
    const { expression, condition, assignment } = calculate(reads)
    let observations: { reads: Access; expression: typeof expression } | undefined
    function explain({ code, details }: Reason, path: Path) {
      if (!details) return { code }
      if (!observations) {
        const reads: Access = new Set()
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
          const { key, index } = operand(node.target, path, true)
          writes.add(key)
          return { kind: node.kind, id: node.id, operand: index, path }
        }
        default: {
          const { slot, key, value, operand } = assignment(node, path)
          if (node.kind === 'increment') previousReads.add(key)
          if (node.kind === 'boost') {
            const pulse = node.curve === 'pulse'
            if (pulse) pulses.push(operand)
            if (node.policy) {
              if (!use(row, names[slot], node.policy))
                throw new CompositionError(
                  [...path, 'policy'],
                  '같은 효과에 다른 정책이 있습니다. ' + names[slot] + '#' + node.policy.id,
                  'effect.conflict',
                )
              applied.push({ operand, policy: node.policy })
            }
            return {
              kind: 'boost',
              operand,
              value,
              duration: ticks(node.duration),
              pulse,
              path,
              policy: node.policy,
            }
          }
          return { kind: node.kind, operand, value, path }
        }
      }
    }
    return {
      get foreign() {
        return foreign
      },
      get counted() {
        return counted
      },
      links,
      transactions,
      pulses,
      applied,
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
      operand,
    }
  }

  /** Compile one rule against its row. The program does not mention the row,
   * apart from the source paths of rules an entity declares itself. */
  function compileRule(row: Row, path: Path, rule: Rule): Bound {
    const start = { work: store.work, operations: operations.length, ...folded, ...optimized }
    const { trigger } = rule
    const operands: Operand[] = []
    const compiler = scope(row, path, fieldsOf(trigger) ?? trigger.kind === 'event', operands)
    const { reads } = compiler
    const instructions = compiler.instructions(rule.effects)
    let test: Predicate | undefined, watches: Access | undefined, observed: number | undefined
    switch (trigger.kind) {
      case 'event':
      case 'at':
      case 'every':
      case 'frequency':
        break
      case 'deadline':
        observed = compiler.operand(trigger.tick, [...path, 'trigger', 'tick']).index
        reads.add(observed)
        break
      case 'changed':
        // Keep sampled values in the topological order. A change to one of
        // them alone cannot wake this predicate or cause its effects to run.
        observed = compiler.operand(trigger.source, [...path, 'trigger', 'source']).index
        watches = new Set([observed])
        break
      default:
        watches = new Set()
        test = compiler.calculate(watches).condition(trigger)
    }
    if (watches) for (const key of watches) reads.add(key)
    const inputs = new Set(reads)
    // A read-modify-write consumes the previous value. It is a read for
    // access control, but does not add a self-edge to the reactive graph.
    for (const key of compiler.previousReads) reads.add(key)
    const { detailReads } = compiler
    if (detailReads) for (const key of detailReads) reads.add(key)
    return {
      links: compiler.links,
      foreign: compiler.foreign,
      counted: compiler.counted,
      program: {
        operands,
        dimensional: store.dimensional,
        instructions,
        test,
        observed,
        transactions: compiler.transactions,
        pulses: compiler.pulses,
        policies: compiler.applied,
        inputs,
        reads,
        detailReads,
        watches,
        writes: compiler.writes,
        emits: [...compiler.emits],
        relationReads: [...compiler.relationReads],
        failures: compiler.failures,
        handlers: compiler.handlers,
        reported: compiler.reported,
        declarations: compiler.declarations,
        operations: operations.slice(start.operations),
        cost: start.work - store.work,
        expressions: folded.expressions - start.expressions,
        predicates: folded.predicates - start.predicates,
        pruned: optimized.pruned - start.pruned,
        reused: optimized.reused - start.reused,
        fused: optimized.fused - start.fused,
      },
    }
  }
  /** Supply the operands of another row. Anything that could change the
   * compiled result, or be an error, is left to the compiler itself. */
  function bindRow(program: Program, row: Row): Bound | undefined {
    if (program.cost > store.work || program.dimensional !== store.dimensional) return
    const entity = row.entity.id
    const links: number[] = []
    let foreign: Set<string> | undefined, counted: Set<string> | undefined
    for (const { node, write, unit } of program.operands) {
      if (node.kind === 'count') {
        const owner = node.entity ?? entity
        links.push(relationships.aggregate(node, entity, row.path))
        ;(counted ??= new Set()).add(owner)
        continue
      }
      const slot = resolveSlot(bindings, entity, node, write)
      if (typeof slot !== 'number') return
      const name = names[slot]
      if (program.dimensional && !sameData(types.get(name)?.unit, unit)) return
      const owner = cells.get(name)!.entity
      if (owner !== entity) (foreign ??= new Set()).add(owner)
      links.push(slot)
    }
    for (const { operand, policy } of program.policies)
      if (!use(row, names[links[operand]], policy, false)) return
    for (const { operand, policy } of program.policies) use(row, names[links[operand]], policy)
    if (foreign) for (const other of foreign) (row.foreign ??= new Set()).add(other)
    if (counted) for (const other of counted) (row.counted ??= new Set()).add(other)
    store.work -= program.cost
    folded.expressions += program.expressions
    folded.predicates += program.predicates
    optimized.pruned += program.pruned
    optimized.reused += program.reused
    optimized.fused += program.fused
    for (const operation of program.operations) operations.push(operation)
    return { program, links, foreign, counted }
  }
  function compile(row: Row, path: Path, rule: Rule, shared: boolean): Bound {
    // An observation names its row, and a host may count its own bindings.
    if (!shared || capture.level !== 'off') return compileRule(row, path, rule)
    const program = programs.get(rule)
    const bound = program && bindRow(program, row)
    if (bound) return bound
    const compiled = compileRule(row, path, rule)
    if (compiled.program.operations.every((op) => isStandard(op.id)))
      programs.set(rule, compiled.program)
    return compiled
  }

  const { rates, programs } = store
  function declare(trigger: Trigger, path: Path) {
    if (trigger.kind === 'frequency') rates.set(trigger, frequencyOf(trigger, [...path, 'trigger']))
    else store.declareEvent(trigger, path)
  }
  function schedule(row: Row, action: Action, trigger: Trigger) {
    const { entity, fields } = action
    switch (trigger.kind) {
      case 'event': {
        // Broadcast and targeted delivery keep identical declaration order.
        // A single-entity input should never scan the entire ECS query.
        let routes = events.get(trigger.name)
        if (!routes) {
          // Only a broadcastable contract needs a second index of every action.
          routes = {
            broadcast: trigger.target ? undefined : [],
            targets: journal ? new Overlay(new Map<string, Action[]>(), journal) : new Map(),
            rows: 0,
            fields,
          }
          assign(events, trigger.name, routes, journal)
        }
        const { broadcast } = routes
        if (broadcast)
          insert(
            broadcast,
            lowerBound(broadcast, (item) => item.order, action.order),
            action,
            journal,
          )
        const target = routes.targets.get(entity)
        if (target) target.push(action)
        else {
          routes.targets.set(entity, [action])
          routes.rows++
          journal?.add(() => routes.rows--)
        }
        break
      }
      case 'at':
        row.timers.push({ first: ticks(trigger.time), period: 0, action })
        break
      case 'every': {
        const period = ticks(trigger.period)
        row.timers.push({ first: period, period, action })
        break
      }
      case 'frequency': {
        const frequency = rates.get(trigger)!
        const { period, count, remainder, bias } = frequency
        row.timers.push({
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
  let registered = 0
  function register(row: Row, id: string, path: Path, rule: Rule, position: number, shared = false) {
    // Registration follows declaration order in a full link.
    const order = store.compact ? position : registered++
    const entity = row.entity.id
    if (rule.id) {
      if (namedRules.has(id)) throw new CompositionError([...path, 'id'], '중복 규칙 ' + id)
      namedRules.add(id)
    }
    const hit = cache?.get(id, path, rule, store.work)
    if (hit) {
      store.work -= hit.cost
      folded.expressions += hit.expressions
      folded.predicates += hit.predicates
      optimized.pruned += hit.pruned
      optimized.reused += hit.reused
      optimized.fused += hit.fused
      for (const operation of hit.operations) operations.push(operation)
      const action = { ...hit.action, order }
      actions.set(id, action)
      schedule(row, action, rule.trigger)
      for (const slot of pulsedSlots(action)) feed(names[slot], clock)
      rules.push(hit.info)
      row.rules.push(hit.info)
      if (hit.foreign) for (const other of hit.foreign) (row.foreign ??= new Set()).add(other)
      if (hit.counted) for (const other of hit.counted) (row.counted ??= new Set()).add(other)
      return
    }
    const { trigger } = rule
    const work = store.work
    const { program, links, foreign, counted } = compile(row, path, rule, shared)
    const action: Action = {
      id,
      entity,
      order,
      path,
      fields: fieldsOf(trigger),
      ...(trigger.kind === 'event' && { event: trigger.name }),
      instructions: program.instructions,
      links,
    }
    actions.set(id, action)
    for (const { path, body } of program.transactions) transactions.push({ path, body, links })
    for (const operand of program.pulses) feed(names[links[operand]], clock)
    const reads = named(program.reads, links),
      writes = named(program.writes, links),
      watches = program.watches && named(program.watches, links)
    const { emits, relationReads } = program
    switch (trigger.kind) {
      case 'event':
      case 'at':
      case 'every':
      case 'frequency':
        schedule(row, action, trigger)
        break
      case 'deadline': {
        const slot = links[program.observed!]
        const alarm = { order, path: [...path, 'trigger', 'tick'] }
        const alarms = deadlines.get(slot)
        if (!alarms) assign(deadlines, slot, [alarm], journal)
        else
          insert(
            alarms,
            lowerBound(alarms, (item) => item.order, order),
            alarm,
            journal,
          )
        // Only strictly future instants can run. This is a temporal
        // dependency, so a rule can safely rearm its own column.
        row.timers.push({ first: Infinity, period: 0, action, deadline: slot })
        break
      }
      default: {
        if (trigger.kind === 'changed') {
          const slot = links[program.observed!]
          assign(observedChanges, slot, (observedChanges.get(slot) ?? 0) + 1, journal)
          action.change = { slot, direction: trigger.direction }
          reactions.set(id, { kind: 'changed', action, watches: watches! })
        } else reactions.set(id, { kind: 'edge', test: program.test!, action, watches: watches! })
        paths.set(id, path)
        graph.set(id, named(program.inputs, links))
        for (const name of writes) feed(name, id)
      }
    }
    if (rule.access) {
      const declared = rule.access
      const used = { reads, writes, emits }
      const compiler = scope(row, path)
      for (const key of relationReads)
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
        for (const key of used[access])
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
        const access = use.direction === 'output' ? reads : writes
        if (!access.includes(name))
          throw new CompositionError(
            [...origin, 'ref'],
            '규칙이 사용하지 않는 포트 ' + name,
            'signal.unused',
          )
        checkPortUse(name, use, published.get(name), [...paths.get(name)!, 'port'])
      }
    }
    const { detailReads, failures, handlers, reported, declarations } = program
    const info: RuleInfo = {
      id,
      entity,
      path,
      trigger,
      reads,
      ...(relationReads.length && { relationReads }),
      ...(detailReads?.size && { detailReads: named(detailReads, links) }),
      ...(watches && { watches }),
      writes,
      emits,
      failures,
      handlers,
      ...(reported.length && { reported }),
      ...(declarations.length && { bindings: declarations }),
    }
    rules.push(info)
    row.rules.push(info)
    const { expressions, predicates, pruned, reused, fused } = program
    cache?.put({
      action,
      rule,
      info,
      cost: work - store.work,
      expressions,
      predicates,
      pruned,
      reused,
      fused,
      operations: program.operations,
      foreign,
      counted,
    })
  }

  /** Compile the ranges, creation expressions and derived values of each row.
   * Returns the creation expressions in dependency order. */
  function compileCells(targets: readonly Row[]) {
    const initialize = new Map<string, Compute>()
    const dependencies = new Map<string, string[]>()
    for (const row of targets) {
      const budget = store.work
      for (const [index, name] of row.cells.entries()) {
        const cell = cells.get(name)!
        const slot = row.slots[index]
        const type = types.get(name)
        if (type) {
          const path = paths.get(name)!
          if (type.initialize !== undefined) {
            const compiler = scope(row, path)
            const compute = compiler.expression(type.initialize, [...path, 'initialize'], name)
            const inputs = named(compiler.reads)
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
          check(store.ranges, row.serial, (ctx) => {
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
        if (cell.computed === undefined) store.initial[slot] = cell.initial ?? 0
        else {
          store.initial[slot] = 0
          const path = paths.get(name)!
          const compiler = scope(row, path)
          const compute = compiler.expression(
            cell.computed,
            [...path, type ? 'computed' : 'value'],
            name,
          )
          if (compiler.failures.length) derivedFailures.set(slot, compiler.failures)
          graph.set(name, named(compiler.reads))
          reactions.set(name, { kind: 'derive', slot, compute })
        }
      }
      row.cost += budget - store.work
    }
    for (const [name, reads] of dependencies)
      dependencies.set(
        name,
        reads.filter((key) => initialize.has(key)),
      )
    try {
      return executionOrder(dependencies).map((name) => ({
        name,
        slot: slots.get(name)!,
        compute: initialize.get(name)!,
      }))
    } catch (error) {
      if (error instanceof DependencyCycle)
        throw new CompositionError(paths.get(error.cycle[0])!, error.message, 'field.cycle')
      throw error
    }
  }
  function check(list: Check[], serial: number, run: Check['run']) {
    insert(
      list,
      lowerBound(list, (item) => item.serial, serial + 1),
      { serial, run },
      journal,
    )
  }
  function compileInvariants(row: Row) {
    const entity = row.entity.id
    const budget = store.work
    for (const { condition, path } of row.invariants) {
      const compiler = scope(row, path)
      const start = operations.length
      const test = compiler.condition(condition, path)
      const reads = named(compiler.reads)
      const context = {
        entity,
        reads,
        sources: reads.flatMap((name) => sources.get(name)?.inputs ?? []),
      }
      if (
        !compiler.relationReads.size &&
        operations.length === start &&
        reads.every((key) => cells.get(key)?.initial !== undefined) &&
        !test({ tick: 0, values: store.initial, links: [], payload: 0 })
      )
        throw new CompositionError(
          path,
          '초기값이 제약을 위반합니다. ' + entity,
          'component.constraint',
          'compile',
          context,
        )
      check(store.limits, row.serial, (ctx) => {
        if (!test(ctx))
          throw new EngineFault(issue('component.constraint', { kind: 'rejection', path, context }))
      })
    }
    row.cost += budget - store.work
  }
  function registerRules(row: Row) {
    const budget = store.work
    row.entity.rules.forEach((rule, j) => {
      const path = [...row.path, 'rules', j]
      declare(rule.trigger, path)
      register(
        row,
        row.entity.id + '#' + (rule.id ?? j),
        path,
        rule,
        orderOf(entityGroup, row.serial, j),
      )
    })
    row.cost += budget - store.work
  }
  function registerSystem(row: Row, i: number) {
    const system = game.systems[i]
    const path = ['systems', i]
    const budget = store.work
    charge(path)
    if (!matchesRow(bindings, row.entity.id, system.query)) {
      row.cost++
      return false
    }
    row.systems.push(i)
    system.rules.forEach((rule, j) =>
      register(
        row,
        system.id + '/' + row.entity.id + '#' + (rule.id ?? j),
        [...path, 'rules', j],
        rule,
        orderOf(systemGroup + i, row.serial, j),
        true,
      ),
    )
    row.cost += budget - store.work
    return true
  }
  function checkAxis(query: NamedQuery, type: NumericType | undefined, at: Path) {
    const { within } = query.definition
    if (!within) return
    if (type?.space !== within.space) throw new CompositionError(at, '좌표계가 다릅니다.', 'query.space')
    if (!type.unit) throw new CompositionError(at, '좌표 단위가 필요합니다.', 'unit.missing')
    checkUnit(type.unit, within.unit, at)
  }
  function checkEmpty(query: NamedQuery) {
    const { definition, path } = query
    const { within } = definition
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
    if (definition.where) syntax.inspect(definition.where, [...path, 'where'])
    definition.orderBy?.forEach(({ value }, j) =>
      syntax.inspect(value, [...path, 'orderBy', j, 'value']),
    )
    within?.coordinates.forEach((ref, j) => {
      const at = [...path, 'within', 'coordinates', j]
      syntax.inspect(ref, at)
      const { type } = fieldAt(game.types?.[ref.component], ref.path)
      checkAxis(query, type && isNumeric(type) ? type : undefined, at)
    })
  }
  const selects = ({ network, definition }: NamedQuery, id: string) =>
    (!network || network.has(id)) && matchesRow(bindings, id, definition.requires)
  function candidate(query: NamedQuery, row: Row) {
    const { definition, path } = query
    const { within } = definition
    const { id } = row.entity
    const budget = store.work
    charge(path)
    const compiler = scope(row, path)
    const test = definition.where && compiler.condition(definition.where, [...path, 'where'])
    const keys = definition.orderBy?.map(({ value }, j) =>
      compiler.expression(value, [...path, 'orderBy', j, 'value']),
    )
    row.cost += budget - store.work
    if (!within) return assign(query.candidates, id, { id, test, keys }, journal)
    const axes = within.coordinates.map((ref, j) => {
      const at = [...path, 'within', 'coordinates', j]
      const slot = compiler.locate(ref, at)
      checkAxis(query, types.get(names[slot]), at)
      return slot
    })
    const near: Candidate = {
      id,
      keys,
      test: (ctx) =>
        (!test || test(ctx)) &&
        Math.hypot(...axes.map((slot, j) => ctx.values[slot] - within.center[j])) <= within.radius,
    }
    assign(query.candidates, id, near, journal)
  }
  return {
    game,
    store,
    registry,
    settings,
    capture,
    cache,
    optimized,
    folded,
    operations,
    rules,
    transactions,
    graph,
    feeds,
    reactions,
    derivedFailures,
    entities,
    dataScope,
    bindings,
    charge,
    survey,
    checkTypes,
    relate(next: Relationships) {
      relationships = next
    },
    resolveStored,
    place,
    scope,
    declare,
    compileCells,
    compileInvariants,
    registerRules,
    registerSystem,
    checkEmpty,
    selects,
    candidate,
  }
}

const forbidden = new Set(['wait', 'boost', 'cancel', 'dispel'])
/** An atomic region can only undo column writes. Follow everything its writes
 * can wake, once for all regions, and refuse an effect that would escape. */
export function sealer(
  dependents: (slot: number) => readonly number[],
  stepOf: (index: number) => Reaction,
  charge: (path: Path) => void,
) {
  const slots = new Set<number>(),
    visited = new Set<number>()
  function seal(origin: Path, body: readonly Instruction[], links: readonly number[]) {
    const stack = body.map((op) => ({ op, links }))
    while (stack.length) {
      const { op, links } = stack.pop()!
      const enter = (body: readonly Instruction[]) => {
        for (const op of body) stack.push({ op, links })
      }
      charge(origin)
      if (forbidden.has(op.kind) || draws(op))
        throw new CompositionError(
          op.path,
          'atomic 범위에서 되돌릴 수 없는 연산입니다. ' +
            op.kind +
            ' · ' +
            locatePaths(origin, Number).join('.'),
          'atomic.unsupported',
        )
      if ('body' in op) enter(op.body)
      if (op.kind === 'recover') for (const branch of op.handlers) enter(branch.body)
      if (op.kind === 'sequence') for (const stage of op.stages) enter(stage)
      if (!('operand' in op)) continue
      const pending = [links[op.operand]]
      for (const slot of pending) {
        if (slots.has(slot)) continue
        slots.add(slot)
        for (const index of dependents(slot)) {
          if (visited.has(index)) continue
          charge(origin)
          visited.add(index)
          const reaction = stepOf(index)
          if (reaction.kind === 'derive') pending.push(reaction.slot)
          else
            for (const op of reaction.action.instructions)
              stack.push({ op, links: reaction.action.links })
        }
      }
    }
  }
  return { slots, visited, seal }
}
export function selection(query: NamedQuery) {
  const { orderBy, limit } = query.definition
  return (ctx: Context) => {
    const selected: { id: string; values: number[] }[] = []
    for (const row of query.candidates.values())
      if (!row.test || row.test(ctx))
        selected.push({ id: row.id, values: row.keys?.map((key) => key(ctx)) ?? [] })
    return selected
      .sort((a, b) => {
        for (const [j, value] of a.values.entries())
          if (value !== b.values[j])
            return (value - b.values[j]) * (orderBy![j].direction === 'asc' ? 1 : -1)
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
      })
      .slice(0, limit)
      .map((row) => row.id)
  }
}

/** Resolve symbolic references and joins once. State is laid out by component,
 * densely, without allocating entityCount × componentCount cells for sparse data. */
export function linkGame(
  ir: Game,
  registry: Algebra,
  settings: OptimizationSettings = optimizationSettings(),
  capture: Collection = collection(),
  cache?: RuleCache,
): Layout {
  const game = expandFunctions(ir)
  // Report a problem where the author wrote it, not where a call expanded to.
  const authored = (error: EngineFault) => (game === ir ? error : relocate(ir, error))
  try {
    return linkAll(ir, game, { registry, settings, capture, cache })
  } catch (error) {
    // Rows are numbered in document order here, so a serial is an index.
    if (error instanceof CompositionError) {
      const { path, message = '', code, phase, context } = error.data
      throw authored(
        new CompositionError(
          locatePaths(path, Number),
          message,
          code,
          phase,
          locatePaths(context, Number),
        ),
      )
    }
    throw error instanceof EngineFault
      ? authored(new EngineFault(locatePaths(error.data, Number)))
      : error
  }
}
function linkAll(ir: Game, game: Game, options: LinkOptions) {
  const store = emptyStore(game)
  const link = linker(game, store, options)
  const { graph, reactions, charge } = link
  const { list, columns, paths, slots, names, deadlines } = store
  const relations: Edge[] = []
  const storage = new Map<string, string[]>()
  for (const [i, entity] of game.entities.entries()) {
    const row = link.survey(entity, store.serial++, ir.entities[i])
    list.push(row)
    for (const id of row.components) {
      const owners = columns.get(id)
      if (owners) owners.push(entity.id)
      else columns.set(id, [entity.id])
    }
    for (const name of row.cells) {
      const column = name.slice(entity.id.length + 1)
      const owners = storage.get(column)
      if (owners) owners.push(name)
      else storage.set(column, [name])
    }
    for (const edge of row.edges) relations.push(edge)
  }
  link.checkTypes()
  for (const row of list) for (const key of row.stored) link.resolveStored(key)
  for (const keys of storage.values())
    for (const name of keys) {
      slots.set(name, names.length)
      store.bounds.push(store.constraints.get(name))
      names.push(name)
    }
  for (const row of list) row.slots = row.cells.map((name) => slots.get(name)!)
  for (const { from, to, path } of relations)
    if (!store.rows.has(to)) {
      // During the source survey, report a dangling endpoint once at its
      // declaration, even when several effects refer to the same edge.
      for (const edge of relations) store.links.set(edge.from + '.' + edge.relation, edge.to)
      throw referenceError(game, link.bindings, from, path, 'relation', { member: 'to', subject: to })
    }
  const relationships = linkRelations(game, link.dataScope, relations, store.links, store.stored)
  link.relate(relationships)
  store.initial = new Float64Array(names.length)
  const initializers = link.compileCells(list)
  for (const row of list) link.compileInvariants(row)
  for (const row of list) link.registerRules(row)
  const systems = new Set<string>()
  for (const [i, system] of game.systems.entries()) {
    const path = ['systems', i]
    if (systems.has(system.id)) throw new CompositionError([...path, 'id'], '중복 시스템 ' + system.id)
    systems.add(system.id)
    system.rules.forEach((rule, j) => link.declare(rule.trigger, [...path, 'rules', j]))
    let found = false
    for (const entity of columns.get(system.query[0]) ?? [])
      if (link.registerSystem(store.rows.get(entity)!, i)) found = true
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

  const known = new Set<string>()
  for (const [i, definition] of (game.queries ?? []).entries()) {
    const path = ['queries', i]
    const { within } = definition
    if (known.has(definition.id))
      throw new CompositionError([...path, 'id'], '중복 질의 ' + definition.id)
    known.add(definition.id)
    for (const [j, role] of (definition.include ?? []).entries())
      if (!relationships.types.has(role) && !relationships.inverse.has(role))
        throw new CompositionError([...path, 'include', j], '알 수 없는 관계입니다.', 'query.reference')
    const query: NamedQuery = {
      definition,
      path,
      candidates: new Map(),
      ...(definition.traverse && {
        network: new Set(
          relationships.traverse(definition.traverse.start, definition.traverse.relation),
        ),
      }),
    }
    const rows = (columns.get(definition.requires[0]) ?? []).filter((id) => link.selects(query, id))
    if (within && within.center.length !== within.coordinates.length)
      throw new CompositionError(
        [...path, 'within', 'center'],
        '좌표의 차원이 다릅니다.',
        'query.dimension',
      )
    if (!rows.length) link.checkEmpty(query)
    for (const id of rows) link.candidate(query, store.rows.get(id)!)
    store.queries.push(query)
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
    const owner = reaction.kind === 'derive' ? store.cells.get(id)!.entity : reaction.action.entity
    store.rows.get(owner)!.steps.push(index)
    for (const input of inputs) {
      if (input === clock) temporal.push(index)
      else dependents[slots.get(input)!].push(index)
    }
  }
  for (const [slot, [first]] of deadlines) {
    if (continuous.has(names[slot]))
      throw new CompositionError(
        first.path,
        '예약 시각은 이산 값으로 선언하세요.',
        'schedule.continuous',
      )
  }
  const { seal } = sealer(
    (slot) => dependents[slot],
    (index) => steps[index],
    charge,
  )
  for (const { path, body, links } of link.transactions) seal(path, body, links)
  bindPorts(ir, store.published)
  // Tools read the whole graph on demand. Most structural edits never do.
  function describe(): GameGraph {
    const shapes = new Map<string, GameGraph['archetypes'][number]>()
    const storedOwners = new Map<string, string[]>()
    for (const { entity, components: parts, stored } of list) {
      const components = parts.toSorted()
      const roles = [...new Set((entity.relations ?? []).map((r) => r.id))].sort()
      const key = components.join(',') + '|' + roles.join(',')
      const shape = shapes.get(key)
      if (shape) shape.entities.push(entity.id)
      else shapes.set(key, { components, relations: roles, entities: [entity.id] })
      for (const name of stored) {
        const column = name.slice(entity.id.length + 1)
        const owners = storedOwners.get(column) ?? []
        owners.push(entity.id)
        storedOwners.set(column, owners)
      }
    }
    let offset = 0
    return {
      folded: link.folded,
      archetypes: [...shapes.values()],
      operations: link.operations,
      columns: Array.from(storage, ([component, keys]) => {
        const start = offset
        offset += keys.length
        return { component, offset: start, entities: keys.map((key) => store.cells.get(key)!.entity) }
      }),
      ...(storedOwners.size && {
        stored: Array.from(storedOwners, ([component, entities]) => ({ component, entities })),
      }),
      relations,
      order,
      nodes: order.map((id) => ({
        id,
        inputs: [...new Set(graph.get(id))],
        path: paths.get(id) ?? [],
        ...(store.constraints.has(id) && { bounds: store.constraints.get(id) }),
      })),
      rules: link.rules,
    }
  }
  const sequence = Int32Array.from(steps, (_, i) => i)
  return planOf(link, {
    relationships,
    initializers,
    steps,
    sequence,
    positions: sequence.slice(),
    dependents,
    temporal,
    header: ir,
    ir: () => ir,
    program: () => game,
    describe,
    canonical: () => Int32Array.from(names, (_, i) => i),
    compareSlots: (a, b) => a - b,
  })
}

// Only a full link expands a graph, and there a serial is the document index.
// A recompiled game keeps the metadata of each reused rule by identity.
const descriptions = new WeakMap<RuleInfo, RuleInfo>()
function described(rule: RuleInfo) {
  let result = descriptions.get(rule)
  if (!result) descriptions.set(rule, (result = locatePaths(rule, Number)))
  return result
}

export type Propagation = {
  /** Stable identities. A position in `sequence` only says when a step runs. */
  steps: Reaction[]
  /** Step by execution rank, or -1 where a rank is unused. */
  sequence: Int32Array
  positions: Int32Array
  dependents: (readonly number[])[]
  temporal: number[]
}
export type Initializer = { name: string; slot: number; compute: Compute }
type Parts = Propagation & {
  relationships: Relationships
  initializers: Initializer[]
  /** The authored declaration. Its entities belong to the first revision. */
  header: Game
  ir: () => Game
  program: () => Game
  describe: () => GameGraph
  canonical: () => Int32Array
  /** The same order for a few slots, without listing every column. */
  compareSlots: (a: number, b: number) => number
}
/** The one interface of a full and a revised plan. Whatever an edit can
 * replace is read through an accessor. */
export function planOf(
  link: Linker,
  parts: Parts,
  origin?: { ir: Game; program: Game; token: object; description: GameGraph },
) {
  const { game, store } = link
  const { slots, names, rows, events, members } = store
  function indexOf(serial: number) {
    return lowerBound(store.list, (row) => row.serial, serial)
  }
  const place = <T>(value: T): T => locatePaths(value, indexOf)
  let cached: {
    ir?: Game
    program?: Game
    graph?: GameGraph
    description?: GameGraph
    dense?: Int32Array
  } = { ir: origin?.ir, program: origin?.program }
  const plan = {
    /** The declaration without its entities is the same for every revision. */
    header: parts.header,
    parts,
    link,
    /** Replaced by each edit. Observations compare it instead of the graph. */
    token: origin?.token ?? {},
    invalidate() {
      cached = {}
      origin = undefined
      plan.token = {}
    },
    get ir() {
      return (cached.ir ??= parts.ir())
    },
    /** The same game with every function call expanded, as it was linked. */
    get program() {
      return (cached.program ??= parts.program())
    },
    /** Sources of this graph still name rows by serial. */
    get graph() {
      return (cached.graph ??= parts.describe())
    },
    /** Immutable, and the same object until the next edit. */
    get description() {
      if (cached.description) return cached.description
      if (origin) return (cached.description = origin.description)
      const { rules, ...graph } = plan.graph
      return (cached.description = freeze({ ...place(graph), rules: rules.map(described) }))
    },
    /** Slots in the order a snapshot stores them. */
    get canonical() {
      return (cached.dense ??= parts.canonical())
    },
    compareSlots: parts.compareSlots,
    place,
    get entities() {
      return store.list
    },
    /** Later rows can be numbered between and after the existing ones. */
    compact: store.compact,
    rowOf: (id: string) => rows.get(id),
    members,
    columns: store.columns,
    sources: store.sources,
    fieldsOf: (entity: string): readonly FieldDescription[] => place(rows.get(entity)?.fields ?? []),
    initializers: parts.initializers,
    stored: store.stored,
    dataScope: link.dataScope,
    relationships: parts.relationships,
    missingComponents(event: string, target: string) {
      if (!rows.has(target)) return []
      return game.systems
        .filter((s) => s.rules.some((r) => r.trigger.kind === 'event' && r.trigger.name === event))
        .flatMap((system) => system.query.filter((id) => !members.has(target + '.' + id)))
    },
    query: (id: string) => {
      const query = store.queries.find((item) => item.definition.id === id)
      return query && selection(query)
    },
    validate(ctx: Context) {
      const { ranges, limits } = store
      for (let i = 0; i < ranges.length; i++) ranges[i].run(ctx)
      for (let i = 0; i < limits.length; i++) limits[i].run(ctx)
    },
    /** The checks that belong to a few rows, after an edit that left all
     * other values alone. */
    validateRows(ctx: Context, targets: readonly Row[]) {
      for (const checks of [store.ranges, store.limits])
        for (const { serial } of targets)
          for (
            let i = lowerBound(checks, (item) => item.serial, serial);
            i < checks.length && checks[i].serial === serial;
            i++
          )
            checks[i].run(ctx)
    },
    registry: link.registry,
    actions: store.actions,
    pathOf: (id: string): Path => store.paths.get(id) ?? [],
    settings: link.settings,
    optimized: link.optimized,
    collection: link.capture,
    tracePath: (id: string) => (link.capture.level === 'detail' ? store.paths.get(id) : undefined),
    derivedFailures: link.derivedFailures,
    slots,
    names,
    get initial() {
      return store.initial
    },
    bounds: store.bounds,
    links: store.links,
    steps: parts.steps,
    get sequence() {
      return parts.sequence
    },
    get positions() {
      return parts.positions
    },
    dependents: parts.dependents,
    get temporal() {
      return parts.temporal
    },
    get timers() {
      const timers = store.list.flatMap((row) => row.timers)
      return timers.sort((a, b) => a.action.order - b.action.order)
    },
    deadlines: store.deadlines as Pick<typeof store.deadlines, 'has' | 'size' | 'keys'>,
    deadlineOf: (slot: number) => store.deadlines.get(slot)?.[0].path,
    observedChanges: store.observedChanges as Pick<Map<number, number>, 'has' | 'size'>,
    fieldsFor: (event: string) => events.get(event)?.fields,
    requiresTarget(event: string) {
      const routes = events.get(event)
      return routes !== undefined && routes.broadcast === undefined
    },
    actionsFor(event: string, entity?: string): readonly Action[] | undefined {
      const routes = events.get(event)
      return entity === undefined ? routes?.broadcast : routes?.targets.get(entity)
    },
  }
  return plan
}
export type Layout = ReturnType<typeof planOf>
