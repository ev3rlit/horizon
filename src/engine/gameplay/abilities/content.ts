import { freeze, type Failure } from './contracts.js'
import { DefinitionRegistry } from './definitions.js'
import { AbilityRuntime } from './runtime.js'

/** Validate authoring input against exactly the registry and extensions used by the runtime. */
export function validateBundle(
  definitions: readonly unknown[],
  implementations: Parameters<typeof AbilityRuntime.create>[1] = {},
  options: Parameters<typeof AbilityRuntime.create>[2] = {},
): readonly Failure[] {
  const issues: Failure[] = []
  const registry = new DefinitionRegistry()
  const rows = new Map<string, number>()
  for (const [index, definition] of definitions.entries()) {
    const result = registry.prepare(definition)
    if (result.status === 'Succeeded') rows.set(`${result.value.kind}.${result.value.id}.data.`, index)
    else
      for (const error of result.failures)
        issues.push({
          ...error,
          path: `definitions[${index}]${error.path ? '.' + error.path.replace(/^\./, '') : ''}`,
        })
  }
  if (issues.length) return freeze(issues)
  const session = AbilityRuntime.create(registry, implementations, options)
  if (session.status === 'Succeeded') session.value.dispose()
  else
    for (const error of session.failures) {
      const prefix = [...rows.keys()].find((key) => error.path?.startsWith(key))
      issues.push(
        prefix
          ? {
              ...error,
              path: `definitions[${rows.get(prefix)}].data.${error.path!.slice(prefix.length)}`,
            }
          : error,
      )
    }
  return freeze(issues)
}
