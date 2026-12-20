import { checkTree } from '../declarations.js'
import { EngineFault, attempt, issue, type SourcePath } from '../result.js'
import type { GamePart } from '../composition/dsl.js'
import type { Effect, Expression, Trigger } from '../composition/schema.js'
import { fragmentSchema, type Contract, type Plugin } from './schema.js'

type Access = 'reads' | 'writes' | 'emits' | 'raises'

/** Inspect every emitted rule before the linker specializes an ECS query.
 * An empty query today may have matching entities after a structural edit.
 * Scope is the numeric component name, including explicit relation targets. */
export function enforce(
  plugin: Plugin,
  contract: Contract,
  feature: Plugin['registrations'][number]['feature'],
) {
  const allowed = {
    reads: new Set(contract.reads),
    writes: new Set(contract.writes),
    emits: new Set(contract.emits),
    raises: new Set(contract.raises),
  }
  function check(access: Access, name: string, fragmentPath: SourcePath) {
    if (!allowed[access].has(name))
      throw new EngineFault(
        issue('plugin.access', {
          phase: 'compile',
          kind: 'invariant',
          context: {
            plugin: plugin.manifest.id,
            version: plugin.manifest.version,
            use: contract.use,
            access,
            name,
            fragmentPath,
          },
        }),
      )
  }

  function inspect(node: Expression | Trigger | Effect, path: SourcePath): void {
    if (typeof node === 'number') return
    switch (node.kind) {
      case 'reported':
        if (node.fallback !== undefined) inspect(node.fallback, [...path, 'fallback'])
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
      case 'ref':
      case 'related':
        return check('reads', node.component, path)
      case 'call':
        // Primitive options are opaque data, only arguments are expressions.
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
        check('raises', node.code, path)
        node.details?.forEach((detail, i) => inspect(detail.value, [...path, 'details', i, 'value']))
        return
      case 'dispel':
      case 'cancel':
        return check('writes', node.target.component, [...path, 'target'])
      case 'set':
      case 'increment':
      case 'boost':
        if (node.kind === 'increment') check('reads', node.target.component, [...path, 'target'])
        check('writes', node.target.component, [...path, 'target'])
        return inspect(node.value, [...path, 'value'])
      case 'emit':
        check('emits', node.name, path)
        return inspect(node.value, [...path, 'value'])
      case 'atomic':
      case 'recover':
      case 'sequence':
      case 'parallel':
      case 'chance':
      case 'guard':
        if (node.kind === 'guard') inspect(node.condition, [...path, 'condition'])
        effects(node.effects, path)
        if (node.kind === 'recover')
          node.handlers.forEach((handler, i) => effects(handler.effects, [...path, 'handlers', i]))
        return
      default:
        return node satisfies never
    }
  }
  function effects(items: Effect[], path: SourcePath) {
    items.forEach((effect, i) => inspect(effect, [...path, 'effects', i]))
  }
  function visit(node: GamePart, path: SourcePath): void {
    if ('version' in node) {
      for (const group of ['entities', 'systems'] as const)
        node[group].forEach((value, i) => visit(value, [...path, group, i]))
      return
    }
    if (node.kind === 'override') return visit(node.item, [...path, 'item'])
    if (node.kind === 'system') {
      node.query.forEach((name, i) => check('reads', name, [...path, 'query', i]))
    } else {
      for (const [i, component] of node.components.entries()) {
        const at = [...path, 'components', i]
        check('writes', component.id, at)
        if (component.kind === 'derive') inspect(component.value, [...at, 'value'])
      }
    }
    for (const [i, rule] of node.rules.entries()) {
      const at = [...path, 'rules', i]
      inspect(rule.trigger, [...at, 'trigger'])
      effects(rule.effects, at)
    }
  }
  return {
    ...(feature.sourcePath && { sourcePath: feature.sourcePath }),
    declaration: feature.declaration.transform((raw) => {
      const parsed = attempt(
        () => {
          checkTree(raw)
          return fragmentSchema.parse(raw)
        },
        'compile',
        'plugin.fragment',
      )
      if (!parsed.ok)
        throw new EngineFault(
          issue('plugin.output', {
            phase: 'compile',
            kind: 'invariant',
            cause: parsed.error,
            context: { plugin: plugin.manifest.id, version: plugin.manifest.version, use: contract.use },
          }),
        )
      const parts = parsed.value
      if (Array.isArray(parts)) parts.forEach((node, i) => visit(node, [i]))
      else visit(parts, [])
      return parts
    }),
  }
}
