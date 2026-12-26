import { createHash } from 'node:crypto'
import { relative } from 'node:path'
import { collectUsage, lastName } from './examples.js'
import { compare, extractPackage } from './extract.js'
import { collectGuides } from './guides.js'
import {
  indexSchema,
  SCHEMA_VERSION,
  type ApiIndex,
  type IndexDiagnostic,
  type TypeEntry,
} from './schema.js'
import { API, version } from './typescript.js'
import { discoverPackages, portable } from './workspace.js'

export class IndexError extends Error {
  constructor(readonly diagnostics: readonly IndexDiagnostic[]) {
    super(diagnostics.map(({ subject, message }) => `${subject}: ${message}`).join('\n'))
  }
}

/** Read the public surface of every package under `root`. Sources are only
 * parsed and type checked: no engine module is imported or executed. */
export function compileIndex(root: string): ApiIndex {
  const api = new API({ cwd: root })
  try {
    const packages = discoverPackages(api, root)
    if (!packages.length)
      throw new IndexError([
        { code: 'config', severity: 'error', subject: '.', message: 'No package publishes a module' },
      ])
    const types = new Map<string, TypeEntry>()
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
        const part = extractPackage(root, pack, project.program, project.checker, new Map(types))
        for (const type of part.types) types.set(type.id, type)
        return part
      } finally {
        snapshot.dispose()
      }
    })
    const extracted = parts.flatMap((part) => part.functions).sort((a, b) => compare(a.id, b.id))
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
    const constants = parts.flatMap((part) => part.constants).sort((a, b) => compare(a.id, b.id))
    const published = new Set([
      ...functions.flatMap(({ id, aliases }) => [id, ...aliases]),
      ...constants.flatMap(({ id, aliases }) => [id, ...aliases]),
      ...[...types.values()].flatMap(({ paths }) => paths),
    ])
    const content = {
      schemaVersion: SCHEMA_VERSION as typeof SCHEMA_VERSION,
      typescript: version,
      packages: packages.map(({ name, version }) => ({ name, ...(version && { version }) })),
      modules: parts.flatMap((part) => part.modules).sort((a, b) => compare(a.path, b.path)),
      functions,
      types: [...types.values()].sort((a, b) => compare(a.id, b.id)),
      constants,
      guides: collectGuides(root, published),
      diagnostics: diagnostics.sort((a, b) => compare(a.subject, b.subject)),
    }
    return indexSchema.parse({
      ...content,
      hash: 'sha256:' + createHash('sha256').update(JSON.stringify(content)).digest('hex'),
    })
  } finally {
    api.close()
  }
}
