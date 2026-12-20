import { checkTree } from '../declarations.js'
import { EngineFault, attempt, issue, type SourcePath } from '../result.js'
import type { GamePart } from '../composition/dsl.js'
import { accessWalker } from '../composition/access.js'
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

  const access = accessWalker({
    read: (node, at) => check('reads', node.component, at),
    write(node, at, readsPrevious) {
      if (readsPrevious) check('reads', node.component, at)
      check('writes', node.component, at)
    },
    emit: (name, at) => check('emits', name, at),
    raise: (code, at) => check('raises', code, at),
  })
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
        if (component.kind === 'derive') access.inspect(component.value, [...at, 'value'])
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
