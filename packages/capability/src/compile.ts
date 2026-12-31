import { relative, resolve } from 'node:path'
import { collectCatalog } from './catalog.js'
import { IndexError } from './diagnostics.js'
import { loadChecks } from './evidence.js'
import { hashContent } from './hash.js'
import { publicPaths } from './references.js'
import { collectUsage, lastName } from './examples.js'
import { compare, extractPackage, type NamespaceRoutes } from './extract.js'
import { collectGuides } from './guides.js'
import { currentSchema, SCHEMA_VERSION, type CurrentIndex, type TypeEntry } from './schema.js'
import { API, version } from './typescript.js'
import { discoverPackages, portable } from './workspace.js'

export { IndexError } from './diagnostics.js'

/** Read the public surface of every package under `root`. Sources are only
 * parsed and type checked: no engine module is imported or executed. */
export function compileIndex(root: string, options: { checks?: string } = {}): CurrentIndex {
  root = resolve(root)
  const api = new API({ cwd: root })
  try {
    const packages = discoverPackages(api, root)
    if (!packages.length)
      throw new IndexError([
        { code: 'config', severity: 'error', subject: '.', message: 'No package publishes a module' },
      ])
    const types = new Map<string, TypeEntry>()
    const namespaces: NamespaceRoutes = new Map()
    const parts = packages.map((pack) => {
      const snapshot = api.updateSnapshot({ openProjects: [pack.config] })
      try {
        const project = snapshot.getProject(pack.config)
        if (!project) throw Error('Cannot open ' + portable(relative(root, pack.config)))
        const broken = project.program.getConfigFileParsingDiagnostics()
        if (broken.length)
          throw new IndexError(
            broken.map(({ text }) => ({
              code: 'config',
              severity: 'error',
              subject: portable(relative(root, pack.config)),
              message: text,
            })),
          )
        const part = extractPackage(
          root,
          pack,
          project.program,
          project.checker,
          new Map(types),
          namespaces,
        )
        for (const type of part.types) types.set(type.id, type)
        return part
      } finally {
        snapshot.dispose()
      }
    })
    const extracted = parts.flatMap((part) => part.functions).sort((a, b) => compare(a.id, b.id))
    const constants = parts.flatMap((part) => part.constants).sort((a, b) => compare(a.id, b.id))
    // Include calls on returned objects as well as the namespace and functions.
    for (const { path, aliases } of namespaces.values()) {
      if (!aliases.length) continue
      const extend = (paths: string[], target = paths) => {
        for (const route of paths.filter((id) => id === path || id.startsWith(path + '.'))) {
          for (const alias of aliases) target.push(alias + route.slice(path.length))
        }
      }
      for (const entry of [...extracted, ...constants])
        extend([entry.id, ...entry.aliases], entry.aliases)
      for (const type of types.values()) extend(type.paths)
    }
    const usage = collectUsage(api, root, packages, [
      ...extracted.map(({ id, name, aliases, source }) => ({
        id,
        names: [name, ...aliases].map(lastName),
        source,
      })),
      ...[...types.values()].flatMap((type) =>
        type.members.flatMap(({ name, signatures, source }) =>
          signatures ? [{ id: `${type.id}.${name}`, names: [name], source, member: true }] : [],
        ),
      ),
    ])
    const functions = extracted.map((item) => ({
      ...item,
      examples: usage.get(item.id) ?? [],
    }))
    for (const type of types.values())
      for (const member of type.members) member.examples = usage.get(`${type.id}.${member.name}`) ?? []
    const diagnostics = parts.flatMap((part) => part.diagnostics)
    const taken = new Set<string>()
    for (const { id, aliases } of functions)
      for (const path of [id, ...aliases]) {
        if (taken.has(path))
          diagnostics.push({
            code: 'duplicate',
            severity: 'error',
            subject: path,
            message: 'Two declarations are published under this path',
          })
        taken.add(path)
      }
    const errors = diagnostics.filter(({ severity }) => severity === 'error')
    if (errors.length) throw new IndexError(errors)
    const surface = {
      modules: parts.flatMap((part) => part.modules).sort((a, b) => compare(a.path, b.path)),
      functions,
      types: [...types.values()].sort((a, b) => compare(a.id, b.id)),
      constants,
    }
    const release = packages.some((pack) => pack.name === 'everlight-engine' && pack.directory === root)
    const guides = collectGuides(api, root, publicPaths(surface), diagnostics, release)
    const catalog = collectCatalog(api, root, surface, release)
    const checks = loadChecks(root, catalog.entries, options.checks)
    const parsed = currentSchema.safeParse({
      schemaVersion: SCHEMA_VERSION,
      typescript: version,
      packages: packages.map(({ name, version }) => ({ name, ...(version && { version }) })),
      ...surface,
      guides,
      catalog: { ...catalog, checks },
      diagnostics: diagnostics.sort((a, b) => compare(a.subject, b.subject)),
      hash: 'sha256:' + '0'.repeat(64),
    })
    if (!parsed.success)
      throw new IndexError(
        parsed.error.issues.map((issue) => ({
          code: 'entry',
          severity: 'error',
          subject: issue.path.join('.') || 'index',
          message: issue.message,
        })),
      )
    const { hash: _, ...content } = parsed.data
    return { ...content, hash: hashContent(content) }
  } finally {
    api.close()
  }
}
