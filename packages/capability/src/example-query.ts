/** Project the forward index into example queries without evaluating, reading
 * or inferring support from any of the referenced code. */
import { compareKeys as order } from './canonical.js'
import { apiLookup, itemsOf } from './api.js'
import { checkStatus } from './check.js'
import { moduleNamed, moduleOf, nameOf, page, rank, weigh, words, type Page } from './query.js'
import type { CurrentIndex, Entry, Route, Site } from './schema.js'

type Catalog = CurrentIndex['catalog']
type Search = Page & { module?: string; api?: string; query?: string }
const byId = (a: Entry, b: Entry) => order(a.id, b.id)
function row({ id, summary, variants }: Entry) {
  return { id, summary, variants: ['default', ...variants.filter((v) => v !== 'default').sort()] }
}

/** Resolve identity before intersecting with the requested module. A module
 * can narrow a short name but must not reinterpret a fully qualified name. */
function resolveFilter(index: CurrentIndex, module?: string, api?: string) {
  const path = module && moduleNamed(index, module)
  if (module && !path) return { error: 'api.module', module } as const
  if (!api) return { path } as const
  const [prefix, member, extra] = api.split('#')
  if (extra !== undefined || !prefix || member === '') return { error: 'api.missing', api } as const
  // Scope the lookup before a top-level function can shadow a member in another module.
  // A qualified name already carries its own scope. Check the intersection below.
  const visible = apiLookup(index, api, path).items.filter((item) => item.exported)
  if (!visible.length) return { error: 'api.missing', api } as const
  const matches = visible.filter((item) => !path || item.ids.some((id) => moduleOf(id) === path))
  if (!matches.length) return { error: 'api.moduleMismatch', api, module: path } as const
  const candidates = [...new Set(matches.map((item) => item.ids[0]))].sort()
  if (candidates.length > 1) return { error: 'api.ambiguous', api, candidates } as const
  return { path, canonical: candidates[0] } as const
}

type PublicSite = Site & { target: Extract<Site['target'], { kind: 'api' }> }
function callsOf({ sites }: Catalog, entry: Entry) {
  return entry.routes
    .flatMap((route) => {
      const site = sites[route.site]
      if (site.target.kind !== 'api') return []
      return [{ route, site: site as PublicSite }]
    })
    .sort((a, b) => {
      if (a.route.site !== b.route.site) return a.route.site - b.route.site
      const left = a.route.through,
        right = b.route.through
      for (let i = 0; i < Math.min(left.length, right.length); ++i)
        if (left[i] !== right[i]) return left[i] - right[i]
      return left.length - right.length
    })
}

function callOf({ sites }: Catalog, { route, site }: { route: Route; site: PublicSite }) {
  const through = route.through.flatMap((index) => {
    const { target, at } = sites[index]
    return target.kind === 'local' ? [{ id: target.id, at, declaration: target.declaration }] : []
  })
  const guards = [...new Set([...route.through.flatMap((i) => sites[i].guards), ...site.guards])]
  return { api: site.target.id, via: site.target.via, at: site.at, through, guards, state: route.state }
}

function sectionsFor(index: CurrentIndex, id: string) {
  return index.guides.flatMap((guide) =>
    guide.sections.flatMap(({ links, title }) =>
      links.key && links.exampleRefs.includes(id)
        ? [{ ref: guide.id + '#' + links.key, keywords: links.keywords, title }]
        : [],
    ),
  )
}

/** Search notes name the field that matched, without treating a guide
 * mention as a call or a statically excluded branch as executable. */
export function exampleFind(index: CurrentIndex, { query, module, api, ...range }: Search) {
  const filter = resolveFilter(index, module, api)
  if (filter.error) return filter
  const { catalog } = index
  const names = new Map(itemsOf(index).map((item) => [item.ids[0], item.ids]))
  const wanted = (query ?? '').normalize('NFC').trim().toLowerCase()
  const terms = [...new Set(words(query?.normalize('NFC').trim() ?? ''))]
  const candidates = catalog.entries.toSorted(byId).flatMap((entry) => {
    const calls = callsOf(catalog, entry)
    const matching = calls.filter(
      ({ site: { target } }) =>
        (!filter.canonical || target.id === filter.canonical) &&
        (!filter.path || names.get(target.id)?.some((id) => moduleOf(id) === filter.path)),
    )
    if ((api || module) && !matching.length) return []
    const refs = sectionsFor(index, entry.id)
    const fields = {
      api: [
        ...new Set(
          calls.flatMap(({ site }) =>
            (names.get(site.target.id) ?? [site.target.id]).map((id) =>
              nameOf(id).replace(/@instance$/, ''),
            ),
          ),
        ),
      ],
      id: [entry.id],
      keyword: refs.flatMap((section) => section.keywords),
      helper: entry.routes.flatMap(({ site }) => {
        const { target } = catalog.sites[site]
        return target.kind === 'local' ? [nameOf(target.id)] : []
      }),
      summary: [entry.summary],
      title: refs.map((section) => section.title),
    }
    const weights = { api: 8, id: 10, keyword: 6, helper: 5, summary: 4, title: 4 }
    const scores = terms.map(() => 0)
    const matchedBy: string[] = module ? ['module'] : []
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      const field = weigh(terms, [[fields[key].join(' '), weights[key]]])
      if (field.some(Boolean) || (api && key === 'api')) matchedBy.push(key)
      field.forEach((value, i) => {
        scores[i] = Math.max(scores[i], value)
      })
    }
    if (wanted && !scores.some(Boolean)) return []
    const exact =
      entry.id === wanted
        ? 2
        : [...fields.api, ...fields.helper, ...fields.keyword].some(
              (name) => name.toLowerCase() === wanted,
            )
          ? 1
          : 0
    const item = {
      ...row(entry),
      matchedBy,
      ...(api && {
        callCount: new Set(matching.map(({ route }) => route.site)).size,
        call: callOf(catalog, matching[0]),
      }),
    }
    return [{ item, exact, scores }]
  })
  const sorted = rank(candidates).sort(
    (a, b) => b.exact - a.exact || b.score - a.score || order(a.item.id, b.item.id),
  )
  return page(
    sorted.map((candidate) => candidate.item),
    range,
  )
}

export function exampleList(index: CurrentIndex, range: Page & { module?: string }) {
  if (!range.module) return page(index.catalog.entries.toSorted(byId).map(row), range)
  const found = exampleFind(index, range)
  if ('error' in found) return found
  return { ...found, items: found.items.map(({ id, summary, variants }) => ({ id, summary, variants })) }
}

function inputsOf({ sites }: Catalog, { routes }: Entry) {
  type Input = Route['inputs'][number] & { owner: string }
  const inputs = new Map<string, Input>()
  for (const route of routes) {
    const { owner, target } = sites[route.site]
    const id = target.kind === 'local' ? target.id : owner
    for (const { key, state } of route.inputs) {
      const address = JSON.stringify([id, key])
      const previous = inputs.get(address)
      inputs.set(address, {
        owner: id,
        key,
        state: previous && previous.state !== state ? 'unknown' : state,
      })
    }
  }
  return [...inputs.values()].sort((a, b) => order(a.owner, b.owner) || order(a.key, b.key))
}

function detail(index: CurrentIndex, entry: Entry, variant: string, workspace: readonly string[]) {
  const { catalog } = index
  const checks = catalog.checks
    .filter((check) => check.example === entry.id && check.variant === variant)
    .map((check) => ({
      basis: 'index',
      scope: check.scope,
      profile: check.profile,
      checkId: check.checkId,
      ...checkStatus(check),
      observed: check.result?.observed ?? null,
      artifact: check.result?.artifact ?? null,
      artifactAccess: 'reference',
    }))
  return {
    ...row(entry),
    variant,
    entry: entry.entry,
    project: entry.project,
    export: entry.export,
    sourceAccess: workspace.includes(entry.entry) ? 'workspace' : 'reference',
    inputs: inputsOf(catalog, entry),
    calls: callsOf(catalog, entry).map((site) => callOf(catalog, site)),
    guideRefs: sectionsFor(index, entry.id)
      .map((section) => section.ref)
      .sort(),
    incomplete: entry.incomplete,
    checks,
  }
}

export function exampleDescribe(
  index: CurrentIndex,
  names: readonly string[],
  workspace: readonly string[] = [],
) {
  const { entries } = index.catalog
  const selected = new Set<string>()
  const missing: string[] = []
  const ambiguous = new Map<string, string[]>()
  const variants = new Map<string, string[]>()
  const items = names.flatMap((name) => {
    const [id, variant = 'default', extra] = name.split('@')
    const exact = entries.find((entry) => entry.id === id)
    const candidates = exact ? [exact] : entries.filter((entry) => entry.id.endsWith('/' + id))
    if (candidates.length > 1) {
      ambiguous.set(name, candidates.map((entry) => entry.id).sort())
      return []
    }
    const entry = candidates[0]
    if (!entry || extra !== undefined || !entry.variants.includes(variant)) {
      if (entry) variants.set(entry.id, row(entry).variants)
      missing.push(name)
      return []
    }
    const address = entry.id + '@' + variant
    if (selected.has(address)) return []
    selected.add(address)
    return [detail(index, entry, variant, workspace)]
  })
  return {
    items,
    missing,
    ambiguous: Object.fromEntries(ambiguous),
    variants: Object.fromEntries(variants),
  }
}
