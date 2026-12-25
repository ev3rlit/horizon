import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, type EngineIssue, type SourcePath } from '../result.js'
import { CompositionError, missingFunction } from './calculation.js'
import { checkFunction, freeLocals, nested, substitute, type Lambda } from './functional.js'
import { DependencyCycle, executionOrder } from './graph.js'
import { referenceReportSchema, type ReferenceSite } from './reference-report.js'
import type { Entity, Expression, FunctionDefinition, Game, Invoke, ValueType } from './schema.js'

type Result = 'expression' | 'condition' | 'effect'
type Node = Record<string, unknown>
type Linked = { parameters: readonly string[]; result: Result; body: unknown }
type Functions = NonNullable<Game['functions']>

const conditions = new Set(['above', 'below', 'equals', 'and', 'or', 'not'])
const expressions = new Set([
  'ref',
  'related',
  'count',
  'local',
  'call',
  'gameTime',
  'gameTick',
  'payload',
  'reported',
  'sine',
  'add',
  'multiply',
  'divide',
  'min',
  'max',
  'choose',
])
const expects: Partial<Record<string, Result>> = {
  args: 'expression',
  left: 'expression',
  right: 'expression',
  fallback: 'expression',
  value: 'expression',
  otherwise: 'expression',
  min: 'expression',
  max: 'expression',
  condition: 'condition',
  conditions: 'condition',
  effects: 'effect',
}
const isInvoke = (node: unknown): node is Invoke =>
  !!node && typeof node === 'object' && (node as Node).kind === 'invoke'

function* invocations(node: unknown, path: SourcePath): Generator<{ node: Invoke; path: SourcePath }> {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) yield* invocations(item, [...path, i])
    return
  }
  if (isInvoke(node)) yield { node, path }
  for (const key of nested) yield* invocations((node as Node)[key], [...path, key])
}

/** Expand calls below a declaration, keeping every untouched node identical.
 * Each expanded node keeps the path of its call, so two calls of one function
 * remain separate instructions for saves, traces and recovery. */
function expander(functions: ReadonlyMap<string, Linked>) {
  function call(node: Invoke, expected: Result, path: SourcePath): unknown {
    const target = functions.get(node.function) ?? missingFunction(node, path)
    const context = { id: node.function }
    if (target.parameters.length !== node.args.length)
      throw new CompositionError(
        [...path, 'args'],
        '함수의 인수 개수가 다릅니다. ' + node.function,
        'function.arity',
        'compile',
        { ...context, expected: target.parameters.length, received: node.args.length },
      )
    if (target.result !== expected)
      throw new CompositionError(
        [...path, 'function'],
        '이 자리에서 사용할 수 없는 함수입니다. ' + node.function,
        'function.result',
        'compile',
        { ...context, expected, received: target.result },
      )
    const args = expand(node.args, 'expression', [...path, 'args']) as Expression[]
    const outside = new Set(args.flatMap((value) => [...freeLocals(value)]))
    const scope = new Map(target.parameters.map((id, i) => [id, args[i]]))
    const body = substitute(target.body, scope, outside)
    // Nested functions can grow geometrically. Stop before the next level.
    bounded(body, path, context)
    return body
  }
  function expand(node: unknown, expected: Result | undefined, path: SourcePath): unknown {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) {
      const items = node.map((item, i) => expand(item, expected, [...path, i]))
      if (items.every((item, i) => item === node[i])) return node
      // A list of effects takes the place of its call, exactly as if the
      // author had written it there. A group would change what they read.
      const flat = items.flat()
      if (expected === 'effect' && flat.length > 64)
        throw new CompositionError(
          path,
          '함수를 펼친 효과가 한 목록의 한도를 넘었습니다.',
          'function.limit',
          'compile',
          { expected: 64, received: flat.length },
        )
      return flat
    }
    if (expected && isInvoke(node)) return call(node, expected, path)
    const source = node as Node
    let copy: Node | undefined
    for (const key of nested) {
      const value = expand(source[key], expects[key], [...path, key])
      if (value !== source[key]) (copy ??= { ...source })[key] = value
    }
    return copy ?? node
  }
  return expand
}
function bounded(value: unknown, path: SourcePath, context: { id?: string } = {}) {
  try {
    checkTree(value)
  } catch {
    throw new CompositionError(
      path,
      '펼친 함수가 크기 또는 깊이 한도를 초과했습니다.',
      'function.limit',
      'compile',
      context,
    )
  }
}

function link(functions: Functions) {
  const linked = new Map<string, Linked>()
  const calls = new Map<string, string[]>()
  for (const [id, spec] of Object.entries(functions)) {
    const path = ['functions', id]
    checkFunction(spec as Lambda, path)
    for (const [name, value] of Object.entries(spec.bound ?? {}))
      for (const free of freeLocals(value))
        throw new CompositionError(
          [...path, 'bound', name],
          '게임의 함수에는 바깥 지역 값을 묶을 수 없습니다. ' + free,
          'function.unbound',
          'compile',
          { id: free },
        )
    const uses: string[] = []
    for (const part of ['bound', 'body'] as const) {
      const at = [...path, part]
      const roots: [unknown, SourcePath][] =
        part === 'body'
          ? [[spec.body, at]]
          : Object.entries(spec.bound ?? {}).map(([name, value]) => [value, [...at, name]])
      for (const [root, origin] of roots)
        for (const { node, path } of invocations(root, origin)) {
          if (!Object.hasOwn(functions, node.function)) missingFunction(node, path)
          uses.push(node.function)
        }
    }
    calls.set(id, uses)
  }
  let order: string[]
  try {
    order = executionOrder(calls)
  } catch (error) {
    if (!(error instanceof DependencyCycle)) throw error
    throw new CompositionError(
      ['functions', error.cycle[0], 'body'],
      '함수가 자기 자신을 다시 호출합니다. ' + error.cycle.join(' → '),
      'function.cycle',
      'compile',
      { cycle: error.cycle },
    )
  }
  const expand = expander(linked)
  for (const id of order) {
    const { parameters, bound, body } = functions[id]
    const path = ['functions', id]
    const result = resultOf(body, linked)
    const supplied = new Map(
      Object.entries(bound ?? {}).map(([name, value]) => [
        name,
        expand(value, 'expression', [...path, 'bound', name]) as Expression,
      ]),
    )
    const expanded = substitute(expand(body, result, [...path, 'body']), supplied, new Set())
    bounded(expanded, path, { id })
    linked.set(id, {
      parameters,
      result,
      body: freeze(expanded),
    })
  }
  return linked
}
function resultOf(body: FunctionDefinition['body'], linked: ReadonlyMap<string, Linked>): Result {
  if (Array.isArray(body)) return 'effect'
  if (typeof body === 'number' || expressions.has(body.kind)) return 'expression'
  if (body.kind === 'invoke') return linked.get(body.function)!.result
  return conditions.has(body.kind) ? 'condition' : 'effect'
}

// Structural edits relink a live game, but most of its frozen declarations
// are the same objects. Reuse their expansion for the same function table.
const cache = new WeakMap<Functions, ReturnType<typeof expansion>>()
function expansion(functions: Functions) {
  const expand = expander(link(functions))
  const done = new WeakMap<object, unknown>()
  function visit<T extends object>(source: T, run: () => T): T {
    const known = done.get(source)
    if (known) return known as T
    const value = freeze(run())
    done.set(source, value)
    return value
  }
  const formula = <T>(value: T, expected: Result, path: SourcePath) => expand(value, expected, path) as T
  function type(source: ValueType, path: SourcePath): ValueType {
    switch (source.type) {
      case 'number':
      case 'integer': {
        const { initialize, computed } = source
        const next = {
          initialize: formula(initialize, 'expression', [...path, 'initialize']),
          computed: formula(computed, 'expression', [...path, 'computed']),
        }
        if (next.initialize === initialize && next.computed === computed) return source
        return {
          ...source,
          ...(initialize !== undefined && { initialize: next.initialize }),
          ...(computed !== undefined && { computed: next.computed }),
        }
      }
      case 'struct':
        return {
          ...source,
          fields: Object.fromEntries(
            Object.entries(source.fields).map(([id, field]) => [
              id,
              type(field, [...path, 'fields', id]),
            ]),
          ),
          ...(source.constraints && {
            constraints: formula(source.constraints, 'condition', [...path, 'constraints']),
          }),
        }
      default:
        return source
    }
  }
  function rules<T extends { rules: Game['systems'][number]['rules'] }>(owner: T, path: SourcePath): T {
    let changed = false
    const rules = owner.rules.map((rule, i) => {
      const at = [...path, 'rules', i]
      const next = visit(rule, () => {
        const trigger = formula(rule.trigger, 'condition', [...at, 'trigger'])
        const effects = formula(rule.effects, 'effect', [...at, 'effects'])
        if (trigger === rule.trigger && effects === rule.effects) return rule
        const expanded = { ...rule, trigger, effects }
        bounded(expanded, at)
        return expanded
      })
      changed ||= next !== rule
      return next
    })
    return changed ? { ...owner, rules } : owner
  }
  function entity(source: Entity, path: SourcePath): Entity {
    const components = source.components.map((part, i) => {
      if (part.kind !== 'derive') return part
      const value = formula(part.value, 'expression', [...path, 'components', i, 'value'])
      return value === part.value ? part : { ...part, value }
    })
    const next = rules(source, path)
    return components.some((part, i) => part !== source.components[i]) ? { ...next, components } : next
  }
  const member = (source: Entity, i: number) => visit(source, () => entity(source, ['entities', i]))
  function game(source: Game): Game {
    return {
      ...source,
      ...(source.types && {
        types: Object.fromEntries(
          Object.entries(source.types).map(([id, value]) => [
            id,
            visit(value, () => type(value, ['types', id])),
          ]),
        ),
      }),
      entities: source.entities.map(member),
      systems: source.systems.map((row, i) => visit(row, () => rules(row, ['systems', i]))),
      ...(source.queries && {
        queries: source.queries.map((query, i) =>
          visit(query, () => {
            const path = ['queries', i]
            return {
              ...query,
              ...(query.where && { where: formula(query.where, 'condition', [...path, 'where']) }),
              ...(query.orderBy && {
                orderBy: query.orderBy.map((key, j) => ({
                  ...key,
                  value: formula(key.value, 'expression', [...path, 'orderBy', j, 'value']),
                })),
              }),
            }
          }),
        ),
      }),
    }
  }
  return { game, entity: member, formula }
}
export function functionsOf(source: Pick<Game, 'functions'>) {
  const { functions } = source
  if (!functions) return
  let current = cache.get(functions)
  if (!current) cache.set(functions, (current = expansion(functions)))
  return current
}
/** The declaration keeps its functions. Only the linker reads this form. */
export const expandFunctions = (source: Game): Game => functionsOf(source)?.game(source) ?? source

export type DeclarationSite = {
  /** Position in the authored game, inside a function body when it came from one. */
  path: SourcePath
  /** Calls leading there, outermost first. */
  calls: SourcePath[]
}
const opaque = new Set(['options', 'values', 'catalog', 'processors', 'default', 'fields'])
type Argument = { node: unknown; path: SourcePath; scope: Scope }
type Scope = ReadonlyMap<string, Argument>

/** Follow an expanded position back through calls, bodies and arguments. */
export function declarationSite(game: Game, expanded: SourcePath): DeclarationSite {
  const table = game.functions ?? {}
  const calls: SourcePath[] = []
  let node: unknown = game
  let path: SourcePath = []
  let scope: Scope = new Map()
  let literal = false
  const callee = (item: unknown) =>
    isInvoke(item) && Object.hasOwn(table, item.function) ? table[item.function] : undefined
  function enter(item: Invoke) {
    const { parameters, bound, body } = table[item.function]
    const inner = new Map<string, Argument>()
    const base = ['functions', item.function]
    for (const [id, value] of Object.entries(bound ?? {}))
      inner.set(id, { node: value, path: [...base, 'bound', id], scope: new Map() })
    for (const [i, id] of parameters.entries())
      inner.set(id, { node: item.args[i], path: [...path, 'args', i], scope })
    calls.push(path)
    node = body
    path = [...base, 'body']
    scope = inner
  }
  const widths = new Map<string, number>()
  /** How many entries of the expanded list one authored entry became. */
  function width(item: unknown): number {
    const target = callee(item)
    if (!target) return 1
    const { function: name } = item as Invoke
    let size = widths.get(name)
    if (size === undefined) {
      widths.set(name, 1)
      size = [target.body].flat().reduce<number>((sum, entry) => sum + width(entry), 0)
      widths.set(name, size)
    }
    return size
  }
  /** Enter calls and parameters here without moving on in the program. */
  function settle() {
    while (!literal && node && typeof node === 'object' && calls.length < 1024) {
      const item = node as Node
      const supplied = item.kind === 'local' ? scope.get(item.id as string) : undefined
      if (supplied) ({ node, path, scope } = supplied)
      else if (callee(node)) enter(node as Invoke)
      else return
    }
  }
  for (const step of expanded) {
    if (!literal && typeof step === 'number') {
      let offset = step
      settle()
      while (Array.isArray(node)) {
        let index = 0
        while (index < node.length && offset >= width(node[index])) offset -= width(node[index++])
        path = [...path, index]
        node = node[index]
        if (!callee(node)) break
        settle()
      }
      continue
    }
    settle()
    const item = node as Node | undefined
    if (item?.kind === 'withValue' && step === 'effects' && scope.has(item.id as string)) {
      const inner = new Map(scope)
      inner.delete(item.id as string)
      scope = inner
    }
    if (!item || item.type === undefined)
      literal ||= opaque.has(String(step)) || (step === 'where' && item?.kind === 'count')
    node = item && typeof item === 'object' && Object.hasOwn(item, step) ? item[step] : undefined
    path = [...path, step]
  }
  settle()
  return { path, calls }
}

/** Report a link failure where the author can edit it. */
export function relocate(game: Game, error: unknown): unknown {
  if (!(error instanceof EngineFault)) return error
  const { path, calls } = declarationSite(game, error.data.path)
  const references = referenceReportSchema.safeParse(error.data.context.references)
  if (!calls.length && !references.success) return error
  const data: EngineIssue = {
    ...error.data,
    path,
    context: {
      ...error.data.context,
      ...(calls.length && { calls }),
      ...(references.success && { references: mergeSites(game, references.data) }),
    },
  }
  if (error instanceof CompositionError)
    return new CompositionError(data.path, error.message, data.code, data.phase, data.context)
  return new EngineFault(data)
}
type Report = ReturnType<typeof referenceReportSchema.parse>
function mergeSites(game: Game, report: Report): Report {
  const sites: ReferenceSite[] = []
  for (const site of report.sites) {
    const { path } = declarationSite(game, site.path)
    const known = sites.find((item) => sameData(item.path, path))
    if (!known) {
      sites.push({ ...site, path, examples: site.examples.map((item) => ({ ...item })) })
      continue
    }
    known.affected += site.affected
    for (const example of site.examples) {
      const same = known.examples.find((item) => item.reason === example.reason)
      if (same) same.count += example.count
      else known.examples.push({ ...example })
    }
  }
  return { ...report, sites, total: sites.length + report.omitted }
}
