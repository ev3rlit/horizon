// Test oracle: interpret the source tree from scratch. Do not import the linker,
// its dependency plan or any runtime value, even for scope resolution.
import type {
  ContextProgram,
  ContextValue,
  Expression,
  ScopeDefinition,
} from '../packages/engine/src/context/schema'

export function reference(
  program: ContextProgram,
  scopes: ScopeDefinition[],
  scope: string,
  external?: (name: string, args: ContextValue[]) => ContextValue,
) {
  const branches = new Map<string, Set<string>>()
  const providers = new Map<string, string | null>()
  const active = new Set<string>()
  const values = new Map<string, ContextValue>()
  function resolve(key: string): ContextValue {
    const input = program.inputs.find((item) => item.id === key)
    if (input) {
      let cursor: string | undefined = scope
      while (cursor !== undefined) {
        const layer: ScopeDefinition = scopes.find((row) => row.id === cursor)!
        if (layer.values && Object.hasOwn(layer.values, key)) {
          providers.set(key, layer.id)
          return layer.values[key]
        }
        cursor = layer.parent
      }
      providers.set(key, null)
      return input.default
    }
    if (active.has(key)) throw Error('context.cycle')
    active.add(key)
    const deps = new Set<string>()
    branches.set(key, deps)
    function interpret(e: Expression): ContextValue {
      if ('read' in e) {
        deps.add(e.read)
        return resolve(e.read)
      }
      if ('literal' in e) return e.literal
      if ('select' in e) {
        const name = String(interpret(e.select))
        return interpret(Object.hasOwn(e.cases, name) ? e.cases[name] : e.otherwise)
      }
      const args = e.args.map(interpret)
      if (e.call === 'sum') return Number(args[0]) + Number(args[1])
      if (e.call === 'times') return Number(args[0]) * Number(args[1])
      if (external) return external(e.call, args)
      throw Error('unsupported oracle operation')
    }
    const result = interpret(program.derived!.find((row) => row.id === key)!.value)
    active.delete(key)
    return result
  }
  for (const field of [...program.inputs, ...(program.derived ?? [])])
    values.set(field.id, resolve(field.id))
  return { values, branches, providers }
}

export function generated(seed: number) {
  let state = seed
  return (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state * n) / 0x100000000)
  }
}
