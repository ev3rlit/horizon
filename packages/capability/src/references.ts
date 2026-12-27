import type { At, CurrentIndex } from './schema.js'
import { compareKeys } from './canonical.js'

export const location = (at: At) => `${at.file}:${at.line}:${at.column}`
export const compareAt = (a: At, b: At) =>
  compareKeys(a.file, b.file) || a.line - b.line || a.column - b.column

/** Class instances and static members have different public addresses. */
export function publicPaths(index: Pick<CurrentIndex, 'functions' | 'types' | 'constants'>) {
  const paths = new Map<string, string>()
  for (const type of index.types) {
    for (const path of type.paths) {
      paths.set(path, type.paths[0])
      for (const member of type.members) {
        const suffix = '.' + member.name + (type.kind === 'class' ? '@instance' : '')
        paths.set(path + suffix, type.paths[0] + suffix)
      }
    }
  }
  for (const item of [...index.functions, ...index.constants])
    for (const path of [item.id, ...item.aliases]) paths.set(path, item.id)
  return paths
}

export function validateReferences(
  index: CurrentIndex,
  fail: (subject: string, detail: string) => void,
) {
  const { entries, sites, checks } = index.catalog
  const paths = publicPaths(index)
  const unique = (set: Set<string>, value: string, subject: string) => {
    if (set.has(value)) fail(subject, 'Duplicate ' + value)
    set.add(value)
  }
  for (const table of [index.functions, index.types, index.constants, entries, index.guides]) {
    const ids = new Set<string>()
    for (const { id } of table) unique(ids, id, id)
  }
  sites.forEach(({ at, target }, i) => {
    if (i && compareAt(sites[i - 1].at, at) >= 0) fail(location(at), 'Duplicate or unsorted site')
    if (target.kind === 'api' && paths.get(target.via) !== target.id)
      fail(location(at), 'Unknown or inconsistent API ' + target.via)
  })
  const variants = new Map<string, Set<string>>()
  for (const entry of entries) {
    if (entry.variants[0] !== 'default') fail(entry.entry, 'Missing default variant')
    const names = new Set<string>()
    for (const variant of entry.variants) unique(names, variant, entry.entry)
    variants.set(entry.id, names)
    const routes = new Set<string>()
    for (const route of entry.routes) {
      const at = sites[route.site]?.at
      const subject = at ? location(at) : entry.entry
      const path = [...route.through, route.site]
      unique(routes, path.join('/'), subject)
      if (!at || route.through.some((i) => sites[i]?.target.kind !== 'local'))
        fail(subject, 'Broken route ' + path.join('/'))
      if (new Set(path).size !== path.length) fail(subject, 'Cyclic route')
    }
  }
  for (const guide of index.guides) {
    const keys = new Set<string>()
    for (const { links, line, uses } of guide.sections) {
      const subject = guide.file + ':' + line
      if (links.key) unique(keys, links.key, subject)
      for (const ref of links.exampleRefs)
        if (!variants.has(ref)) fail(subject, 'Unknown example ' + ref)
      for (const mention of links.mentions)
        if (!paths.has(mention.api)) fail(location(mention.at), 'Unknown API ' + mention.api)
      if (uses.some((id) => !paths.has(id))) fail(subject, 'Unknown API in uses')
    }
  }
  const checked = new Set<string>()
  for (const check of checks) {
    const { example, variant, scope, profile, checkId } = check
    if (!variants.get(example)?.has(variant)) fail(example, 'Unknown check target ' + variant)
    // A valid digest cannot turn a recording into a device measurement.
    const outcome = check.result?.observed.outcome
    if (outcome && outcome !== 'error' && outcome !== 'rejected') {
      const required = {
        compiled: 'plan',
        submitted: 'recording',
        replayed: 'gameplay',
        measured: 'device',
      }
      if (required[outcome] !== scope) fail(example, outcome + ' is incompatible with ' + scope)
    }
    unique(checked, JSON.stringify([example, variant, scope, profile, checkId]), example)
  }
}
