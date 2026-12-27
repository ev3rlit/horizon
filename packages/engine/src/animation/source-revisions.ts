import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { AnimationOperation, AnimationSource } from './source.js'

export type SourceRevision = number | string
type Identity = Record<string, string | number>
type Body = { identity: Identity; value: unknown; path: SourcePath }
type Definition = Body & { operation: AnimationOperation }
function conflict(code: string, { identity, path }: Body): never {
  throw new EngineFault(
    issue('animation.' + code, { kind: 'rejection', phase: 'compile', path, context: identity }),
  )
}
function sameDefinition(a: Definition, b: Definition) {
  const x = a.operation,
    y = b.operation
  if ('recipe' in x !== 'recipe' in y) return false
  // Providers may reinstall an identical serializable definition. Never inspect
  // Function.toString(), which loses closures and varies by bundler.
  if (a.value !== undefined || b.value !== undefined) return sameData(a.value, b.value)
  if (x.declaration !== y.declaration) return false
  return 'recipe' in x
    ? 'recipe' in y && x.recipe === y.recipe
    : !('recipe' in y) && x.evaluate === y.evaluate && x.outputs === y.outputs
}
/** Create an isolated source, definition and fixed-asset revision registry. No frame samples enter it. */
export function revisionBook() {
  const sources = new Map<string, Body>(),
    definitions = new Map<string, Definition>(),
    assets = new Map<string, Body>()
  function compile() {
    const pending = new Map<string, Definition>()
    function install(library: string, use: string, op: AnimationOperation, path: SourcePath) {
      const identity = { library, use, revision: op.revision }
      const key = JSON.stringify([library, use, op.revision])
      const prior = pending.get(key) ?? definitions.get(key)
      const value = op.body === undefined ? undefined : freeze(structuredClone(op.body))
      if (value !== undefined) checkTree(value)
      const item = { identity, path, value, operation: { ...op } }
      if (!op.revision || typeof op.revision !== 'string') conflict('definitionRevision', item)
      if (prior && !sameDefinition(prior, item)) conflict('definitionConflict', item)
      pending.set(key, item)
    }
    function commit(source: AnimationSource, revision?: SourceRevision) {
      for (const [key, item] of pending) {
        const prior = definitions.get(key)
        if (prior && !sameDefinition(prior, item)) conflict('definitionConflict', item)
      }
      if (revision !== undefined) {
        const entry = { identity: { id: source.id, revision }, path: ['id'], value: source }
        const key = JSON.stringify([source.id, revision])
        const old = sources.get(key)
        if (old && !sameData(old.value, source)) conflict('sourceConflict', entry)
        sources.set(key, entry)
      }
      for (const [key, item] of pending) definitions.set(key, item)
    }
    return { install, commit }
  }
  function bind(source: AnimationSource, values: ReadonlyMap<string, unknown>) {
    const pending = new Map<string, Body>()
    for (const [name, value] of values) {
      const input = source.inputs[name]
      if (!('asset' in input)) continue
      const { asset, revision, output } = input
      const key = JSON.stringify([asset, revision, output])
      const item = { identity: { asset, revision, output }, path: ['inputs', name], value }
      const old = pending.get(key) ?? assets.get(key)
      if (old && !sameData(old.value, value)) conflict('assetConflict', item)
      pending.set(key, item)
    }
    for (const [key, item] of pending) assets.set(key, item)
  }
  return { compile, bind }
}
