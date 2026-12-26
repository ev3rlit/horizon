/** Pure lookups over a loaded index. Nothing here reads files or sources. */
import type { FunctionEntry, ApiIndex, TypeEntry } from './schema.js'

export const words = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

const idsOf = (item: FunctionEntry) => [item.id, ...item.aliases]
export const moduleOf = (id: string) => id.slice(0, id.indexOf('#'))
export const nameOf = (id: string) => id.slice(id.indexOf('#') + 1)

/** Accept `composition` for `everlight-engine/composition`, unless several
 * modules end so. Picking one of them would hide the others. */
export function moduleNamed(index: ApiIndex, name: string) {
  const [path, ...others] = modulesLike(index, name)
  return others.length ? undefined : path
}
export function modulesLike(index: ApiIndex, name: string) {
  const paths = modulePaths(index)
  return paths.includes(name) ? [name] : paths.filter((path) => path.endsWith('/' + name))
}
export const modulePaths = (index: ApiIndex) => index.modules.map((module) => module.path)

/** A reader who chose a module should see names importable from that module. */
function seenFrom(item: FunctionEntry, module?: string) {
  if (!module) return item.id
  return idsOf(item).find((id) => moduleOf(id) === module)
}

/** The workspace root comes first, so the engine precedes its tools. */
export function packageOrder(index: ApiIndex) {
  const position = new Map(index.packages.map(({ name }, at) => [name, at]))
  const owners = new Map(index.modules.map((item) => [item.path, position.get(item.package) ?? 0]))
  return (module: string) => owners.get(module) ?? 0
}

export function overview(index: ApiIndex) {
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
export const page = <T>(items: readonly T[], { limit, offset }: Page) => ({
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
export function list(index: ApiIndex, module: string) {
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

/** Shared prefixes stand in for a stemmer: `stacking` finds `stack`. Korean
 * words are shorter and carry particles: `능력을` finds `능력`. */
const short = (text: string) => (/^\p{Script=Hangul}/u.test(text) ? 2 : 3)
const related = (term: string, word: string) =>
  word === term
    ? 3
    : (term.length >= short(term) && word.startsWith(term)) ||
        (word.length >= short(word) + (short(word) === 3 ? 1 : 0) && term.startsWith(word))
      ? 2
      : 0
export function weigh(terms: readonly string[], texts: readonly [string, number][]) {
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
export const summaryOf = ({ summary }: { summary?: string }) => {
  if (!summary) return undefined
  // One sentence is enough to choose; `describe` returns the rest.
  const [sentence] = summary.split(/(?<=[.!?])\s/)
  return sentence
}
/** `oldest` says more than `replace`. A word counts for less the more
 * candidates it matches, so a common name cannot hide a precise description.
 * Agents list alternatives (`branch|ifElse`), so one strong match must beat
 * several weak ones. Matching more of the words still adds up. */
export function rank<T extends { scores: number[] }>(candidates: readonly T[]) {
  const rarity = (candidates[0]?.scores ?? []).map((_, at) => {
    const matches = candidates.filter(({ scores }) => scores[at]).length
    return Math.log2(1 + candidates.length / Math.max(1, matches))
  })
  return candidates.map((candidate) => ({
    ...candidate,
    score: candidate.scores.reduce((sum, value, at) => sum + value * rarity[at], 0),
  }))
}
export type Search = {
  query?: string
  module?: string
  /** Text of the type it must return or accept, e.g. `Effect`. */
  returns?: string
  accepts?: string
} & Page

/** Enough to choose. A type the author never named can run to a full page. */
export const clip = (text: string, limit = 200) =>
  text.length > limit ? text.slice(0, limit) + '…' : text
export const mentions = (type: string, wanted: string) =>
  new RegExp(`(^|[^\\w$])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w$])`).test(type)

export function find(index: ApiIndex, { query = '', module, returns, accepts, ...range }: Search) {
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
  const ranked = rank(candidates)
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
export function lookup(index: ApiIndex, name: string): FunctionEntry[] {
  const [module, member] = name.includes('#') ? name.split('#') : [undefined, name]
  const path = module && moduleNamed(index, module)
  if (module && !path) return []
  return index.functions.filter((item) =>
    idsOf(item).some((id) => nameOf(id) === member && (!path || moduleOf(id) === path)),
  )
}

export function describe(index: ApiIndex, names: readonly string[]) {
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
export function parameterNotes(signatures: FunctionEntry['signatures']) {
  const notes = Object.fromEntries(
    signatures.flatMap((one) =>
      one.parameters.flatMap((p) => (p.description ? [[p.name, p.description]] : [])),
    ),
  )
  return Object.keys(notes).length ? { parameters: notes } : {}
}
const describeType = ({ text, truncated, summary, source }: TypeEntry) => ({
  text: clip(text, TYPE_LIMIT),
  ...(summary && { summary }),
  ...((truncated || text.length > TYPE_LIMIT) && { source: `${source.file}:${source.line}` }),
})
/** A type beside a function is context. Its own entry has all of it. */
const TYPE_LIMIT = 600
