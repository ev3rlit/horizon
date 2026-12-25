/** The names a release promises, compared with the inventory that classifies
 * them by hand. The names come from the index. Only the classes are authored. */
import type { FunctionIndex } from './schema.js'

/** What the package manifests publish besides TypeScript modules. */
export type Publication = {
  name: string
  bin?: Readonly<Record<string, string>>
  exports?: Readonly<Record<string, unknown>>
}
export type Surface = Record<string, Readonly<Record<string, readonly string[]>>>

export function surface(index: FunctionIndex, publications: readonly Publication[]): Surface {
  const modules = new Map(index.modules.map((module) => [module.path, module]))
  const entries: Surface = {}
  for (const { name, bin = {}, exports = {} } of publications) {
    for (const [command, path] of Object.entries(bin))
      entries[`${name}#bin/${command}`] = { bin: [path] }
    for (const [key, spec] of Object.entries(exports)) {
      const path = name + key.slice(1)
      const module = modules.get(path)
      if (module) entries[path] = { value: module.values, type: module.types }
      else if (typeof spec === 'string') entries[path] = { asset: [spec] }
      else throw Error(`${path} is published but not in the function index`)
    }
  }
  return entries
}

const classes = ['alias', 'analyze', 'compile', 'declare', 'execute', 'host', 'schema']
const literal = ['asset', 'bin', 'type']

/** Every mismatch, so that one run is enough to bring the inventory up to date. */
export function audit(inventory: Surface, actual: Surface): string[] {
  const problems: string[] = []
  const compare = (subject: string, listed: readonly string[], found: readonly string[]) => {
    for (const name of new Set(listed)) {
      if (!found.includes(name)) problems.push(`${subject} · ${name} is listed but not published`)
      if (listed.indexOf(name) !== listed.lastIndexOf(name))
        problems.push(`${subject} · ${name} is listed twice`)
    }
    for (const name of found)
      if (!listed.includes(name)) problems.push(`${subject} · ${name} is not classified`)
  }
  compare('entry points', Object.keys(inventory), Object.keys(actual))
  for (const [path, groups] of Object.entries(inventory)) {
    const found = actual[path]
    if (!found) continue
    for (const group of Object.keys(groups))
      if (![...classes, ...literal].includes(group)) problems.push(`${path} · ${group} is not a class`)
    for (const group of literal) compare(path, groups[group] ?? [], found[group] ?? [])
    const values = Object.entries(groups).flatMap(([group, names]) =>
      literal.includes(group) ? [] : names,
    )
    compare(path, values, found.value ?? [])
  }
  return problems
}
