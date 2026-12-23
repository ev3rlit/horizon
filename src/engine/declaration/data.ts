import { freeze, walkData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'

/** Inspect descriptors before spreading, flattening or cloning untrusted parts. */
export function check(value: unknown) {
  walkData(value, {
    independent: (p) => p.at(-1) === 'game' && p.length <= 4,
    table: (p) => p.at(-1) === 'entities' && p.at(-2) === 'game',
  })
}

export function data<const T>(value: T): T {
  check(value)
  return freeze(structuredClone(value))
}

export function invalid(code: string, path: SourcePath, id?: string): never {
  throw new EngineFault(
    issue('runtime.' + code, {
      phase: 'validation',
      kind: 'rejection',
      path,
      context: { committed: false, ...(id && { id }) },
    }),
  )
}

// Reuse existing data constructors, preserving their generics and overloads.
// A fragment must be safe to share before any parent declaration is built.
export function builder<F extends (...args: never[]) => unknown>(create: F): F {
  return ((...args: never[]) => {
    for (const arg of args) if (arg !== undefined) check(arg)
    return data(create(...args))
  }) as F
}
