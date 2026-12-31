import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import type { API } from './typescript.js'

export type Entry = { path: string; types: string; source: string | null }
export type WorkspacePackage = {
  name: string
  version?: string
  directory: string
  /** Project that compiles the package's public entries. */
  config: string
  entries: Entry[]
}
type Manifest = { name: string; version?: string; exports?: string | Record<string, unknown> }

export const portable = (path: string) => path.split(sep).join('/')
export const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

/** Follow the condition an importing TypeScript program would. */
function declarationOf(spec: unknown): string | null {
  if (typeof spec === 'string') return /\.[cm]?tsx?$/.test(spec) ? spec : null
  if (!spec || typeof spec !== 'object') return null
  const { types, import: esm, default: fallback } = spec as Record<string, unknown>
  return declarationOf(types) ?? declarationOf(esm) ?? declarationOf(fallback)
}

/** Published declarations are build output. Translate them back to the source
 * that produced them, so a stale or missing build cannot reach the index. */
function sourceOf(directory: string, types: string, projects: Project[]) {
  const target = resolve(directory, types)
  if (!target.endsWith('.d.ts')) return existsSync(target) ? target : null
  const stem = target.slice(0, -'.d.ts'.length)
  const candidates = projects.flatMap(({ outDir, rootDir }) => {
    const inside = outDir && relative(outDir, stem)
    return inside && !inside.startsWith('..') ? [resolve(rootDir, inside)] : []
  })
  // A package may emit through a bundler, beside a conventional src folder.
  const [, ...rest] = relative(directory, stem).split(sep)
  candidates.push(resolve(directory, 'src', ...rest))
  return (
    candidates.flatMap((path) => [path + '.ts', path + '.tsx']).find((path) => existsSync(path)) ?? null
  )
}
type Project = { config: string; outDir?: string; rootDir: string; files: Set<string> }
function projectsOf(api: API, directory: string): Project[] {
  return readdirSync(directory)
    .filter((name) => /^tsconfig(\..+)?\.json$/.test(name))
    .sort()
    .map((name) => {
      const config = resolve(directory, name)
      const { options, fileNames } = api.parseConfigFile(config)
      const { outDir, rootDir = '.' } = options as { outDir?: string; rootDir?: string }
      return {
        config,
        ...(outDir && { outDir: resolve(directory, outDir) }),
        rootDir: resolve(directory, rootDir),
        files: new Set(fileNames.map((file: string) => resolve(file))),
      }
    })
}

/** The root and `packages/*` are packages when they have a manifest. Only
 * their `exports` decide what is public, so an internal package has none. */
export function discoverPackages(api: API, root: string): WorkspacePackage[] {
  const nested = join(root, 'packages')
  const directories = [
    root,
    ...(existsSync(nested) ? readdirSync(nested).sort() : []).map((name) => join(nested, name)),
  ].filter((directory) => existsSync(join(directory, 'package.json')))
  return directories.flatMap((directory) => {
    const manifest: Manifest = readJson(join(directory, 'package.json'))
    const table = typeof manifest.exports === 'string' ? { '.': manifest.exports } : manifest.exports
    const published = Object.entries(table ?? {}).flatMap(([key, spec]) => {
      const types = declarationOf(spec)
      return types ? [{ path: manifest.name + key.slice(1), types }] : []
    })
    if (!published.length) return []
    const projects = projectsOf(api, directory)
    const entries = published.map((entry) => ({
      ...entry,
      source: sourceOf(directory, entry.types, projects),
    }))
    const sources = entries.flatMap(({ source }) => source ?? [])
    // A package can build against installed peers but index their workspace sources.
    // Otherwise prefer the smallest project that compiles every public entry.
    const eligible = projects
      .filter(({ files }) => sources.every((source) => files.has(source)))
      .sort((a, b) => a.files.size - b.files.size)
    const project =
      eligible.find(({ config }) => config === join(directory, 'tsconfig.api.json')) ?? eligible[0]
    if (!project)
      throw Error(
        `No tsconfig in ${portable(relative(root, directory)) || '.'} includes its public entries`,
      )
    return [
      {
        name: manifest.name,
        ...(manifest.version && { version: manifest.version }),
        directory,
        config: project.config,
        entries,
      },
    ]
  })
}
