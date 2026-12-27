/** Lookups over every public declaration: functions, types, the members of
 * their values and constants. Nothing here reads files or sources. */
import type { ApiIndex, ConstantEntry, FunctionEntry, MemberEntry, TypeEntry } from './schema.js'
import {
  clip,
  list,
  mentions,
  moduleNamed,
  moduleOf,
  nameOf,
  packageOrder,
  page,
  parameterNotes,
  rank,
  summaryOf,
  weigh,
  words,
  type Page,
} from './query.js'

export const apiKinds = [
  'function',
  'method',
  'property',
  'class',
  'interface',
  'type',
  'enum',
  'object',
  'constant',
] as const
export type ApiKind = (typeof apiKinds)[number]
export type Item = {
  kind: ApiKind
  /** Accepted by every command, best first. */
  ids: string[]
  /** Importable, or a member of a value whose type is. */
  exported: boolean
  text: string
  callable?: Pick<FunctionEntry, 'signatures'>
  entry: FunctionEntry | TypeEntry | MemberEntry | ConstantEntry
  owner?: TypeEntry
}

/** A static and an instance member may share a name. Only a class has both. */
const INSTANCE = '@instance'
const memberId = (owner: TypeEntry, path: string, name: string) =>
  `${path}.${name}${owner.kind === 'class' ? INSTANCE : ''}`
const bare = (id: string) => (id.endsWith(INSTANCE) ? id.slice(0, -INSTANCE.length) : id)
/** `Owner.member` → `member`, without splitting `create().batch` twice. */
const last = (id: string) => nameOf(bare(id)).split('.').at(-1)!

const known = new WeakMap<ApiIndex, Item[]>()
export function itemsOf(index: ApiIndex): Item[] {
  const ready = known.get(index)
  if (ready) return ready
  const classes = new Set(
    index.types.filter(({ kind }) => kind === 'class').flatMap(({ paths }) => paths),
  )
  const items = [
    ...index.functions.flatMap((entry): Item[] => {
      const ids = [entry.id, ...entry.aliases]
      // The class itself has an entry with its members and constructor.
      if (entry.kind === 'class' && classes.has(entry.id)) return []
      const owner = entry.id.slice(0, entry.id.lastIndexOf('.'))
      return [
        {
          kind: classes.has(owner) ? 'method' : entry.kind,
          ids,
          exported: true,
          text: textOf(entry),
          callable: entry,
          entry,
        },
      ]
    }),
    ...index.types.flatMap((entry): Item[] => {
      const exported = entry.paths.length > 0
      const paths = exported ? entry.paths : [entry.id]
      return [
        { kind: entry.kind, ids: paths, exported, text: entry.text, entry },
        ...entry.members.map((member): Item => ({
          kind: member.signatures ? 'method' : 'property',
          ids: paths.map((path) => memberId(entry, path, member.name)),
          exported,
          text: textOf(member),
          ...(member.signatures && { callable: { signatures: member.signatures } }),
          entry: member,
          owner: entry,
        })),
      ]
    }),
    ...index.constants.map((entry): Item => ({
      kind: 'constant',
      ids: [entry.id, ...entry.aliases],
      exported: true,
      text: `${entry.name}: ${entry.type}`,
      entry,
    })),
  ]
  known.set(index, items)
  return items
}
function textOf(entry: FunctionEntry | MemberEntry) {
  if (entry.signatures) return entry.signatures.map((one) => one.text).join(' | ')
  const { name, type, optional, readonly } = entry as MemberEntry
  return `${readonly ? 'readonly ' : ''}${name}${optional ? '?' : ''}: ${type}`
}
const seenFrom = ({ ids }: Item, module?: string) =>
  module ? ids.find((id) => moduleOf(id) === module) : ids[0]

/** What each module is for and how much it publishes. */
export function apiOverview(index: ApiIndex) {
  const order = packageOrder(index)
  const counts = new Map<string, Record<string, number>>()
  for (const { kind, ids, owner } of itemsOf(index)) {
    if (owner || kind === 'object') continue
    const group =
      kind === 'function' || kind === 'method'
        ? 'functions'
        : kind === 'constant'
          ? 'constants'
          : 'types'
    for (const module of new Set(ids.map(moduleOf))) {
      const count = counts.get(module) ?? {}
      count[group] = (count[group] ?? 0) + 1
      counts.set(module, count)
    }
  }
  return index.modules
    .toSorted((a, b) => order(a.path) - order(b.path))
    .flatMap(({ path, summary }) => {
      const { functions, types, constants } = counts.get(path) ?? {}
      if (!functions && !types && !constants) return []
      return [
        {
          module: path,
          ...(summary && { summary }),
          ...(functions && { functions }),
          ...(types && { types }),
          ...(constants && { constants }),
        },
      ]
    })
}

/** Everything one module publishes. Values with methods come first, because
 * their methods cannot be found among the module's own functions. */
export function apiList(index: ApiIndex, module: string) {
  const path = moduleNamed(index, module)
  if (!path) return undefined
  const { kinds = [], ...head } = list(index, path)!
  const named = <T extends { summary?: string }>(entries: [string, T][]) =>
    entries.sort(([a], [b]) => (a < b ? -1 : 1))
  const types = named(
    index.types.flatMap((type): [string, TypeEntry][] => {
      const id = type.paths.find((id) => moduleOf(id) === path)
      return id && type.kind !== 'object' ? [[nameOf(id), type]] : []
    }),
  )
  const constants = named(
    index.constants.flatMap((item): [string, ConstantEntry][] => {
      const id = [item.id, ...item.aliases].find((id) => moduleOf(id) === path)
      return id ? [[nameOf(id), item]] : []
    }),
  )
  const methods = ({ members }: TypeEntry) =>
    members.flatMap(({ name, signatures }) => (signatures ? [name] : []))
  const acting = types.filter(([, type]) => methods(type).length)
  const rest = types.filter(([, type]) => !methods(type).length)
  const silent = rest.flatMap(([name, type]) => (type.summary ? [] : [name]))
  return {
    ...head,
    ...(kinds.length && { functions: kinds }),
    ...(acting.length && {
      objects: Object.fromEntries(
        acting.map(([name, type]) => {
          const summary = summaryOf(type)
          return [name, { ...(summary && { summary }), methods: methods(type).join(', ') }]
        }),
      ),
    }),
    ...(rest.length && {
      types: {
        ...Object.fromEntries(
          rest.flatMap(([name, type]) => (type.summary ? [[name, summaryOf(type)!]] : [])),
        ),
        ...(silent.length && { undescribed: silent.join(', ') }),
      },
    }),
    ...(constants.length && {
      constants: Object.fromEntries(constants.map(([name, { type }]) => [name, clip(type, 80)])),
    }),
  }
}

export type ApiSearch = {
  query?: string
  module?: string
  kind?: ApiKind
  returns?: string
  accepts?: string
} & Page

export function apiFind(
  index: ApiIndex,
  { query = '', module, kind, returns, accepts, ...range }: ApiSearch,
) {
  const path = module && moduleNamed(index, module)
  if (module && !path) return undefined
  const terms = [...new Set(words(query))]
  const order = packageOrder(index)
  const wanted = query.trim().toLowerCase()
  const candidates = itemsOf(index).flatMap((item) => {
    const id = seenFrom(item, path)
    if (!id || (kind && item.kind !== kind)) return []
    const signatures = item.callable?.signatures ?? []
    if (returns && !signatures.some((one) => mentions(one.returns, returns))) return []
    if (accepts && !signatures.some((one) => one.parameters.some((p) => mentions(p.type, accepts))))
      return []
    const name = nameOf(bare(id))
    const { summary = '', source } = item.entry
    const scores = weigh(terms, [
      [last(id), 10],
      [name, 6],
      [summary, 5],
      ...signatures.flatMap((one) =>
        one.parameters.flatMap((p): [string, number][] => [
          [p.name, 3],
          [p.description ?? '', 3],
          [p.type, 2],
        ]),
      ),
      ...(item.kind === 'property' ? [[(item.entry as MemberEntry).type!, 2] as [string, number]] : []),
      [moduleOf(id), 2],
      [source.file, 1],
    ])
    if (terms.length && !scores.some(Boolean)) return []
    // Someone who typed the exact name wants that declaration first.
    const exact = [name, last(id), id].some((other) => other.toLowerCase() === wanted)
    return [{ item, id, scores, exact }]
  })
  const ranked = rank(candidates).sort(
    (a, b) =>
      +b.exact - +a.exact ||
      +b.item.exported - +a.item.exported ||
      b.score - a.score ||
      order(moduleOf(a.id)) - order(moduleOf(b.id)) ||
      (a.id < b.id ? -1 : 1),
  )
  const result = page(ranked, range)
  return {
    ...result,
    items: result.items.map(({ item, id }) => {
      const summary = summaryOf(item.entry)
      return { id, kind: item.kind, signature: clip(item.text), ...(summary && { summary }) }
    }),
  }
}

/** Every declaration a name may mean. `grant` alone also means the member
 * `AbilitySystem.grant`, which stands aside for a function of that name. */
export function apiLookup(index: ApiIndex, name: string, within?: string) {
  const items = itemsOf(index)
  const [module, member] = name.includes('#') ? name.split('#') : [within, name]
  const path = module && (moduleNamed(index, module) ?? module)
  const matching = (read: (id: string) => string) =>
    items.filter(({ ids }) =>
      ids.some(
        (id) => (!path || moduleOf(id) === path) && [id, bare(id)].some((one) => read(one) === member),
      ),
    )
  const direct = matching(nameOf)
  const exported = direct.filter((item) => item.exported)
  const members = matching(last).filter((item) => item.exported && !direct.includes(item))
  if (direct.length) return { items: exported.length ? exported : direct, also: members }
  return { items: members, also: [] }
}

/** Few enough to show. More candidates than this need a better name. */
const TOGETHER = 3

/** A module, when given, narrows the names that do not state their own. */
export function apiDescribe(index: ApiIndex, names: readonly string[], module?: string) {
  const table = new Map(index.types.map((type) => [type.id, type]))
  const lookups = names.map((name) => apiLookup(index, name, module))
  const matches = lookups.map(({ items }) => items)
  const also = Object.fromEntries(
    names.flatMap((name, at) => {
      const ids = lookups[at].also.map(({ ids }) => ids[0])
      return ids.length ? [[name, clip(ids.join(', '), 600)]] : []
    }),
  )
  const ambiguous = Object.fromEntries(
    names.flatMap((name, at) =>
      matches[at].length > TOGETHER ? [[name, matches[at].map(({ ids }) => ids[0])]] : [],
    ),
  )
  const found = [...new Set(matches.flatMap((items) => (items.length > TOGETHER ? [] : items)))]
  const modules = found.map(({ ids }) => moduleOf(ids[0]))
  const shown = new Set(found.map(({ entry }) => entry))
  const used = new Set(found.flatMap(({ entry, kind }) => (kind === 'class' ? [] : entry.types)))
  return {
    items: found.map((item) => describeItem(index, item)),
    types: [...used].flatMap((id) => {
      const type = table.get(id)
      return type && !shown.has(type) ? [reference(type, modules)] : []
    }),
    ...(Object.keys(also).length && { also }),
    ...(Object.keys(ambiguous).length && { ambiguous }),
    missing: names.filter((_, at) => !matches[at].length),
  }
}

function describeItem(index: ApiIndex, { ids, kind, exported, callable, entry, owner }: Item) {
  const { summary, deprecated, source } = entry
  const { returns } = entry as FunctionEntry
  const examples = 'examples' in entry ? entry.examples : []
  const [id, ...aliases] = ids
  const guides = guidesFor(index, ids)
  return {
    id,
    kind,
    ...(summary && { summary }),
    ...importing(kind, exported, entry, owner),
    ...(callable && {
      signatures: callable.signatures.map((one) => one.text),
      ...parameterNotes(callable.signatures),
    }),
    ...(kind === 'property' && { signatures: [textOf(entry as MemberEntry)] }),
    ...(kind === 'constant' && { type: (entry as ConstantEntry).type }),
    ...(returns && { returns }),
    ...(deprecated !== undefined && { deprecated }),
    ...('members' in entry && contents(index, entry)),
    ...(examples.length && { examples }),
    ...(aliases.length && { aliases }),
    ...(guides.length && { guides }),
    ...(index.schemaVersion === 3 && {
      guideRefs: index.guides
        .flatMap((guide) =>
          guide.sections.flatMap(({ links }) =>
            links.key && links.mentions.some(({ api }) => ids.includes(api))
              ? [guide.id + '#' + links.key]
              : [],
          ),
        )
        .sort(),
      exampleRefs: index.catalog.entries
        .flatMap((example) =>
          example.routes.some(({ site }) => {
            const { target } = index.catalog.sites[site]
            return target.kind === 'api' && ids.includes(target.id)
          })
            ? [example.id]
            : [],
        )
        .sort(),
    }),
    source: `${source.file}:${source.line}`,
  }
}
/** Say it only when `import { X }` would not work as usual. */
function importing(kind: ApiKind, exported: boolean, entry: Item['entry'], owner?: TypeEntry) {
  if (owner) return {}
  if (!exported) return { import: 'Not exported. You receive it from other functions' }
  if (kind === 'object') return { import: 'Unnamed. You receive it from the call in its id' }
  if (kind === 'class' && !(entry as TypeEntry).value)
    return { import: 'Type only. You receive instances from other functions' }
  return {}
}
function contents(index: ApiIndex, type: TypeEntry) {
  const statics = index.functions.filter(
    ({ id }) => type.kind === 'class' && type.paths.includes(id.slice(0, id.lastIndexOf('.'))),
  )
  const made = index.functions.find((item) => item.kind === 'class' && type.paths.includes(item.id))
  const methods = type.members.filter(({ signatures }) => signatures)
  const line = (entry: FunctionEntry | MemberEntry) => {
    const said = summaryOf(entry)
    return clip(textOf(entry), 300) + (said ? ' — ' + said : '')
  }
  return {
    // Methods and fields below say the same in a form that can be read.
    text: type.members.some(({ signatures }) => signatures) ? clip(type.text, 300) : type.text,
    ...(made && type.value && { constructors: made.signatures.map((one) => one.text) }),
    ...(statics.length && { static: statics.map(line) }),
    ...(methods.length && { methods: methods.map(line) }),
    ...fieldsOf(type),
  }
}
/** `Partial<Omit<Data, 'id'>>` does not show its fields, so list them. */
function fieldsOf(type: TypeEntry) {
  const fields = type.members.filter(({ signatures }) => !signatures)
  const spelled = type.kind === 'interface' || /^type [^=]+= (?:readonly )?\{/.test(type.text)
  return fields.length && !(spelled && !type.truncated)
    ? { properties: fields.map((field) => clip(textOf(field), 300)) }
    : {}
}
function reference(type: TypeEntry, modules: readonly string[]) {
  const summary = summaryOf(type)
  const acting = type.members.flatMap(({ name, signatures }) => (signatures ? [name] : [])).join(', ')
  return {
    // Name it as the module the reader is already importing from does.
    id: type.paths.find((path) => modules.includes(moduleOf(path))) ?? type.paths[0] ?? type.id,
    text: clip(type.text, acting ? 160 : 600),
    ...(summary && { summary }),
    ...(!acting && !alternatives(type.text) && fieldsOf(type)),
    ...(acting && { methods: acting }),
  }
}
/** `A | B`, but not `Omit<A, 'x' | 'y'>`. The text already shows every case. */
function alternatives(text: string) {
  let outer = text
  for (let next = ''; next !== outer;) {
    next = outer
    outer = outer.replace(/=>/g, '').replace(/<[^<>]*>|\{[^{}]*\}|\([^()]*\)|\[[^[\]]*\]/g, '')
  }
  return outer.includes('|')
}
/** Sections whose code uses this name. The shortest are usually the clearest. */
function guidesFor(index: ApiIndex, ids: readonly string[]) {
  return index.guides
    .flatMap((guide) =>
      guide.sections.flatMap(({ uses, title, text }, at) =>
        ids.some((id) => uses.includes(id))
          ? [{ at: `${guide.id}#${at + 1} ${title}`, size: text.length }]
          : [],
      ),
    )
    .sort((a, b) => a.size - b.size)
    .slice(0, 3)
    .map(({ at }) => at)
}
