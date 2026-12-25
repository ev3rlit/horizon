import type { SourcePath } from '../result.js'
import type { Count, Effect, Expression, Invoke, Location, Random, Rule, Trigger } from './schema.js'

type Access = {
  read(node: Location, path: SourcePath): void
  write(node: Location, path: SourcePath, readsPrevious: boolean): void
  relation?(node: Count, path: SourcePath): void
  emit?(name: string, path: SourcePath): void
  raise?(code: string, path: SourcePath): void
  invoke?(node: Invoke, path: SourcePath): void
  unbound?(node: Extract<Expression, { kind: 'local' | 'reported' }>, path: SourcePath): void
}

/** Visit authored operands, including conditions, failure details and lazy
 * branches. Never bind operations or traverse user-defined option records. */
export function accessWalker({ read, write, relation, emit, raise, invoke, unbound }: Access) {
  const locals: string[] | undefined = unbound && []
  let handlers = 0
  function inspect(node: Expression | Random | Trigger | Effect, path: SourcePath): void {
    if (typeof node === 'number') return
    switch (node.kind) {
      case 'reported':
        if (!handlers) unbound?.(node, path)
        if (node.fallback !== undefined) inspect(node.fallback, [...path, 'fallback'])
        return
      case 'local':
        if (!locals?.includes(node.id)) unbound?.(node, path)
        return
      case 'payload':
      case 'gameTime':
      case 'gameTick':
      case 'sine':
      case 'at':
      case 'every':
      case 'frequency':
      case 'event':
      case 'wait':
        return
      case 'deadline':
        return inspect(node.tick, [...path, 'tick'])
      case 'changed':
        return inspect(node.source, [...path, 'source'])
      case 'count':
        return relation?.(node, path)
      case 'ref':
      case 'related':
        return read(node, path)
      case 'call':
        // Primitive options are opaque data, only arguments are expressions.
        node.args.forEach((arg, i) => inspect(arg, [...path, 'args', i]))
        return
      case 'choose':
        inspect(node.condition, [...path, 'condition'])
        inspect(node.value, [...path, 'value'])
        return inspect(node.otherwise, [...path, 'otherwise'])
      case 'random':
        inspect(node.min, [...path, 'min'])
        return inspect(node.max, [...path, 'max'])
      case 'invoke':
        // The body is a separate declaration. Expand first to follow it here.
        invoke?.(node, path)
        node.args.forEach((arg, i) => inspect(arg, [...path, 'args', i]))
        return
      case 'add':
      case 'multiply':
      case 'divide':
      case 'min':
      case 'max':
      case 'equals':
      case 'above':
      case 'below':
        inspect(node.left, [...path, 'left'])
        return inspect(node.right, [...path, 'right'])
      case 'and':
      case 'or':
        node.conditions.forEach((entry, i) => inspect(entry, [...path, 'conditions', i]))
        return
      case 'not':
        return inspect(node.condition, [...path, 'condition'])
      case 'reject':
      case 'fail':
      case 'ensure':
        if (node.kind === 'ensure') inspect(node.condition, [...path, 'condition'])
        raise?.(node.code, path)
        node.details?.forEach((detail, i) => inspect(detail.value, [...path, 'details', i, 'value']))
        return
      case 'dispel':
      case 'cancel':
        return write(node.target, [...path, 'target'], false)
      case 'set':
      case 'increment':
      case 'boost':
        write(node.target, [...path, 'target'], node.kind === 'increment')
        return inspect(node.value, [...path, 'value'])
      case 'emit':
        emit?.(node.name, path)
        return inspect(node.value, [...path, 'value'])
      case 'withValue':
        inspect(node.value, [...path, 'value'])
        locals?.push(node.id)
        try {
          effects(node.effects, path)
        } finally {
          locals?.pop()
        }
        return
      case 'atomic':
      case 'recover':
      case 'sequence':
      case 'parallel':
      case 'chance':
      case 'guard':
        if (node.kind === 'guard') inspect(node.condition, [...path, 'condition'])
        effects(node.effects, path)
        if (node.kind === 'recover') {
          handlers++
          try {
            node.handlers.forEach((handler, i) => effects(handler.effects, [...path, 'handlers', i]))
          } finally {
            handlers--
          }
        }
        return
      default:
        return node satisfies never
    }
  }
  function effects(items: Effect[], path: SourcePath) {
    items.forEach((effect, i) => inspect(effect, [...path, 'effects', i]))
  }
  function rule(item: Rule, path: SourcePath) {
    inspect(item.trigger, [...path, 'trigger'])
    effects(item.effects, path)
  }
  return { inspect, rule }
}
