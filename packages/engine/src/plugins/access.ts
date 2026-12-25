import { checkGameParts } from '../composition/game-tree.js'
import { EngineFault, attempt, issue, type SourcePath } from '../result.js'
import type { GamePart } from '../composition/dsl.js'
import type { ValueType } from '../composition/schema.js'
import { accessWalker } from '../composition/access.js'
import { fragmentSchema, type Contract, type Plugin } from './schema.js'

type Access = 'reads' | 'writes' | 'emits' | 'raises' | 'calls'

/** Inspect every emitted rule before the linker specializes an ECS query.
 * An empty query today may have matching entities after a structural edit.
 * A permission names a full component, including its typed leaves. */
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
    // Only functions this fragment declares, whose bodies are checked below.
    calls: new Set<string>(),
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

  const access = accessWalker({
    read: (node, at) => check('reads', node.component, at),
    relation: (node, at) => check('reads', node.relation, [...at, 'relation']),
    write(node, at, readsPrevious) {
      if (readsPrevious) check('reads', node.component, at)
      check('writes', node.component, at)
    },
    emit: (name, at) => check('emits', name, at),
    raise: (code, at) => check('raises', code, at),
    invoke: (node, at) => check('calls', node.function, [...at, 'function']),
  })
  function inspectType(type: ValueType, at: SourcePath) {
    if (type.type === 'number' || type.type === 'integer') {
      for (const key of ['initialize', 'computed'] as const) {
        const expression = type[key]
        if (expression !== undefined) access.inspect(expression, [...at, key])
      }
    } else if (type.type === 'struct') {
      for (const [field, child] of Object.entries(type.fields))
        inspectType(child, [...at, 'fields', field])
      type.constraints?.forEach((condition, i) => access.inspect(condition, [...at, 'constraints', i]))
    }
  }
  function visit(node: GamePart, path: SourcePath): void {
    if ('version' in node) {
      for (const [name, type] of Object.entries(node.types ?? {})) {
        const at = [...path, 'types', name]
        check('writes', name, at)
        inspectType(type, at)
      }
      for (const [name, spec] of Object.entries(node.functions ?? {})) {
        const at = [...path, 'functions', name]
        for (const [id, value] of Object.entries(spec.bound ?? {}))
          access.inspect(value, [...at, 'bound', id])
        if (Array.isArray(spec.body))
          spec.body.forEach((effect, i) => access.inspect(effect, [...at, 'body', i]))
        else access.inspect(spec.body, [...at, 'body'])
      }
      node.relationTypes?.forEach((value, i) => visit(value, [...path, 'relationTypes', i]))
      node.queries?.forEach((value, i) => visit(value, [...path, 'queries', i]))
      for (const group of ['entities', 'systems'] as const)
        node[group].forEach((value, i) => visit(value, [...path, group, i]))
      return
    }
    if (node.kind === 'override') return visit(node.item, [...path, 'item'])
    if (node.kind === 'relationType') {
      for (const end of ['from', 'to'] as const)
        node[end].forEach((name, i) => check('reads', name, [...path, end, i]))
      return
    }
    if (node.kind === 'query') {
      node.requires.forEach((name, i) => check('reads', name, [...path, 'requires', i]))
      node.include?.forEach((name, i) => check('reads', name, [...path, 'include', i]))
      if (node.where) access.inspect(node.where, [...path, 'where'])
      node.orderBy?.forEach(({ value }, i) => access.inspect(value, [...path, 'orderBy', i, 'value']))
      return
    }
    if (node.kind === 'system') {
      node.query.forEach((name, i) => check('reads', name, [...path, 'query', i]))
    } else {
      for (const name of Object.keys(node.values ?? {})) check('writes', name, [...path, 'values', name])
      for (const [i, component] of node.components.entries()) {
        const at = [...path, 'components', i]
        check('writes', component.id, at)
        if (component.kind === 'derive') access.inspect(component.value, [...at, 'value'])
        if (component.kind === 'data' && component.schema)
          inspectType(component.schema, [...at, 'schema'])
      }
    }
    for (const [i, rule] of node.rules.entries()) {
      const at = [...path, 'rules', i]
      access.rule(rule, at)
    }
  }
  return {
    ...(feature.sourcePath && { sourcePath: feature.sourcePath }),
    declaration: feature.declaration.transform((raw) => {
      const parsed = attempt(
        () => {
          checkGameParts(raw)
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
      allowed.calls.clear()
      for (const part of Array.isArray(parts) ? parts : [parts])
        if ('version' in part)
          for (const name of Object.keys(part.functions ?? {})) allowed.calls.add(name)
      if (Array.isArray(parts)) parts.forEach((node, i) => visit(node, [i]))
      else visit(parts, [])
      return parts
    }),
  }
}
