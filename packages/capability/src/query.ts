/** Pure lookups over a loaded index. Nothing here reads files or sources. */
import type { FunctionEntry, FunctionIndex, TypeEntry } from './schema.js'

const words = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

const idsOf = (item: FunctionEntry) => [item.id, ...item.aliases]
const moduleOf = (id: string) => id.slice(0, id.indexOf('#'))
const nameOf = (id: string) => id.slice(id.indexOf('#') + 1)

/** Accept `composition` for `everlight-engine/composition`. */
function moduleNamed(index: FunctionIndex, name: string) {
  const paths = index.modules.map((module) => module.path)
  return paths.find((path) => path === name) ?? paths.find((path) => path.endsWith('/' + name))
}
export const modulePaths = (index: FunctionIndex) => index.modules.map((module) => module.path)

/** A reader who chose a module should see names importable from that module. */
function seenFrom(item: FunctionEntry, module?: string) {
  if (!module) return item.id
  return idsOf(item).find((id) => moduleOf(id) === module)
}

/** The workspace root comes first, so the engine precedes its tools. */
function packageOrder(index: FunctionIndex) {
  const position = new Map(index.packages.map(({ name }, at) => [name, at]))
  const owners = new Map(index.modules.map((item) => [item.path, position.get(item.package) ?? 0]))
  return (module: string) => owners.get(module) ?? 0
}

export function overview(index: FunctionIndex) {
  const order = packageOrder(index)
  return index.modules
    .toSorted((a, b) => order(a.path) - order(b.path))
    .map(({ path, summary }) => ({
      module: path,
      ...(summary && { summary }),
      functions: index.functions.filter((item) => seenFrom(item, path)).length,
    }))
    .filter((module) => module.functions)
}

export type Page = { limit: number; offset: number }
const page = <T>(items: readonly T[], { limit, offset }: Page) => ({
  total: items.length,
  offset,
  items: items.slice(offset, offset + limit),
})
/** TypeScript's own wrappers say nothing about what a function makes. */
const wrapper =
  /^(?:readonly\s+|(?:Awaited|Exclude|Extract|NonNullable|Omit|Partial|Pick|Promise|Readonly|Required)<)/
/** The named type a function returns, which is what a caller composes with.
 * An unnamed type or a bare type parameter has no kind. */
function kindOf({ signatures: [{ returns, text }] }: FunctionEntry) {
  const brand = /^\w+ & \$brand<"([^"]+)">$/.exec(returns)
  if (brand) return brand[1]
  let type = returns
  while (wrapper.test(type)) type = type.replace(wrapper, '')
  const name = /^[A-Z][\w$]*/.exec(type)?.[0]
  // Type parameters are written before the first parenthesis: `pipe<A>(`.
  const generics = text.slice(0, text.indexOf('(')).split('<').slice(1).join('<')
  return name && !mentions(generics, name) ? name : undefined
}

export type Kind = {
  /** Absent for the last group: unnamed types and kinds with one function. */
  returns?: string
  functions: Record<string, string>
  undescribed?: string[]
}
/** Every function of a module with one sentence each, so a reader who knows no
 * names can still see what exists. */
export function list(index: FunctionIndex, module: string) {
  const path = moduleNamed(index, module)
  if (!path) return undefined
  const members = index.functions
    .flatMap((item) => {
      const id = seenFrom(item, path)
      return id ? [{ name: nameOf(id), item }] : []
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  const kinds = new Map<string | undefined, typeof members>()
  for (const member of members) {
    const kind = kindOf(member.item)
    kinds.set(kind, [...(kinds.get(kind) ?? []), member])
  }
  const shared = [...kinds].filter(([kind, items]) => kind && items.length > 1)
  const rest = members.filter((member) => !shared.some(([, items]) => items.includes(member)))
  const group = (items: typeof members, returns?: string): Kind => {
    const undescribed = items.flatMap(({ name, item }) => (item.summary ? [] : [name]))
    return {
      ...(returns && { returns }),
      functions: Object.fromEntries(
        items.flatMap(({ name, item }) => {
          const summary = summaryOf(item)
          return summary ? [[name, summary]] : []
        }),
      ),
      ...(undescribed.length && { undescribed }),
    }
  }
  const { summary } = index.modules.find((item) => item.path === path)!
  return {
    module: path,
    ...(summary && { summary }),
    kinds: [
      ...shared.sort(([, a], [, b]) => b.length - a.length).map(([kind, items]) => group(items, kind)),
      ...(rest.length ? [group(rest)] : []),
    ],
  }
}

/** Shared prefixes stand in for a stemmer: `stacking` finds `stack`. */
const related = (term: string, word: string) =>
  word === term
    ? 3
    : (term.length > 2 && word.startsWith(term)) || (word.length > 3 && term.startsWith(word))
      ? 2
      : 0
function weigh(terms: readonly string[], texts: readonly [string, number][]) {
  const fields = texts.map(([text, weight]) => [words(text), weight] as const)
  return terms.map((term) =>
    Math.max(
      0,
      ...fields.map(
        ([list, weight]) => weight * Math.max(0, ...list.map((word) => related(term, word))),
      ),
    ),
  )
}
const summaryOf = (item: FunctionEntry) => {
  const { summary } = item
  if (!summary) return undefined
  // One sentence is enough to choose; `describe` returns the rest.
  const [sentence] = summary.split(/(?<=[.!?])\s/)
  return sentence
}
export type Search = {
  query?: string
  module?: string
  /** Text of the type it must return or accept, e.g. `Effect`. */
  returns?: string
  accepts?: string
} & Page

/** Enough to choose. A type the author never named can run to a full page. */
const clip = (text: string) => (text.length > 200 ? text.slice(0, 200) + '…' : text)
const mentions = (type: string, wanted: string) =>
  new RegExp(`(^|[^\\w$])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w$])`).test(type)

export function find(index: FunctionIndex, { query = '', module, returns, accepts, ...range }: Search) {
  const path = module && moduleNamed(index, module)
  if (module && !path) return undefined
  const terms = [...new Set(words(query))]
  const order = packageOrder(index)
  const candidates = index.functions.flatMap((item) => {
    const id = seenFrom(item, path)
    if (!id) return []
    if (returns && !item.signatures.some((one) => mentions(one.returns, returns))) return []
    if (accepts && !item.signatures.some((one) => one.parameters.some((p) => mentions(p.type, accepts))))
      return []
    const scores = weigh(terms, [
      [nameOf(id), 10],
      [item.summary ?? '', 5],
      ...item.signatures.flatMap((one) =>
        one.parameters.flatMap((p): [string, number][] => [
          [p.name, 3],
          [p.description ?? '', 3],
          [p.type, 2],
        ]),
      ),
      [moduleOf(id), 2],
      [item.source.file, 1],
    ])
    if (terms.length && !scores.some(Boolean)) return []
    return [{ item, id, scores }]
  })
  // `oldest` says more than `replace`. A word counts for less the more
  // functions it matches, so a common name cannot hide a precise description.
  const rarity = terms.map((_, at) => {
    const matches = candidates.filter(({ scores }) => scores[at]).length
    return Math.log2(1 + candidates.length / Math.max(1, matches))
  })
  // Agents list alternatives (`branch|ifElse`), so one strong match must
  // beat several weak ones. Matching more of the words still adds up.
  const ranked = candidates.map(({ item, id, scores }) => ({
    item,
    id,
    score: scores.reduce((sum, value, at) => sum + value * rarity[at], 0),
  }))
  // The index is already ordered by id and sort is stable, so ties never move.
  ranked.sort((a, b) => b.score - a.score || order(a.item.module) - order(b.item.module))
  const result = page(ranked, range)
  return {
    ...result,
    items: result.items.map(({ item, id }) => {
      const summary = summaryOf(item)
      return {
        id,
        signature: clip(item.signatures.map((one) => one.text).join(' | ')),
        ...(summary && { summary }),
      }
    }),
  }
}

/** A bare name may belong to several functions. Return them all rather than
 * guess. A module, when given, narrows them. */
export function lookup(index: FunctionIndex, name: string): FunctionEntry[] {
  const [module, member] = name.includes('#') ? name.split('#') : [undefined, name]
  const path = module && moduleNamed(index, module)
  if (module && !path) return []
  return index.functions.filter((item) =>
    idsOf(item).some((id) => nameOf(id) === member && (!path || moduleOf(id) === path)),
  )
}

export function describe(index: FunctionIndex, names: readonly string[]) {
  const table = new Map(index.types.map((type) => [type.id, type]))
  const matches = names.map((name) => lookup(index, name))
  const found = [...new Set(matches.flat())]
  const used = [...new Set(found.flatMap((item) => item.types))]
  return {
    functions: found.map((item) => ({
      id: item.id,
      ...(item.summary && { summary: item.summary }),
      signatures: item.signatures.map((one) => one.text),
      ...parameterNotes(item.signatures),
      ...(item.returns && { returns: item.returns }),
      ...(item.deprecated !== undefined && { deprecated: item.deprecated }),
      examples: item.examples,
      aliases: item.aliases,
      source: `${item.source.file}:${item.source.line}`,
    })),
    types: used.flatMap((id) => {
      const type = table.get(id)
      return type ? [describeType(type)] : []
    }),
    missing: names.filter((_, position) => !matches[position].length),
  }
}
function parameterNotes(signatures: FunctionEntry['signatures']) {
  const notes = Object.fromEntries(
    signatures.flatMap((one) =>
      one.parameters.flatMap((p) => (p.description ? [[p.name, p.description]] : [])),
    ),
  )
  return Object.keys(notes).length ? { parameters: notes } : {}
}
const describeType = ({ text, truncated, summary, source }: TypeEntry) => ({
  text,
  ...(summary && { summary }),
  ...(truncated && { source: `${source.file}:${source.line}` }),
})
