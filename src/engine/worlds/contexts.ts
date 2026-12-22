import type { ContextRuntime, ContextScope, ContextValue } from '../context/index.js'
import { EngineFault, asIssue, type SourcePath } from '../result.js'
import type { WorldHandle } from './runtime.js'

/** Internal scope IDs allow an old instance and an uncommitted candidate to
 * coexist. The public inspection path always uses world capabilities. */
export function openContext(
  contexts: ContextRuntime,
  generation: number,
  values: Record<string, ContextValue>,
  path: SourcePath,
) {
  try {
    return contexts.open({ id: 'world' + generation, parent: 'runtime', kind: 'world', values })
  } catch (error) {
    const problem = asIssue(error)
    const at = problem.path.indexOf('values')
    throw new EngineFault({ ...problem, path: [...path, ...problem.path.slice(at + 1)] })
  }
}
export function inspectContext(scope: ContextScope, key: string, handle?: WorldHandle) {
  const { scope: _, provider, path, ...info } = scope.inspect(key)
  const publicId = (id: string) => (id === 'runtime' ? ('runtime' as const) : handle!)
  return {
    ...info,
    scope: handle ?? 'runtime',
    provider: provider ? publicId(provider) : null,
    path: path.map(publicId),
  }
}
export function overrides(scope: ContextScope, inputs: readonly { id: string }[]) {
  const values: Record<string, ContextValue> = {}
  for (const { id } of inputs) {
    const cell = scope.inspect(id)
    if (cell.provider === scope.id) values[id] = cell.value
  }
  return values
}
