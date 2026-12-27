import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { compareKeys } from './canonical.js'
import { invalid } from './diagnostics.js'
import { inputPath } from './paths.js'
import { compareAt, location, publicPaths } from './references.js'
import {
  exampleId,
  relativePath,
  slug,
  type Entry,
  type CurrentIndex,
  type Site,
  type ModuleEntry,
} from './schema.js'
import { API, originalSymbol, SyntaxKind } from './typescript.js'
import { traceEntry } from './trace.js'

const file = z.strictObject({
  file: relativePath,
  id: exampleId.optional(),
  export: z.string().min(1).optional(),
  variants: z.array(slug).default([]),
})
const manifest = z.strictObject({
  version: z.literal(1),
  projects: z.array(z.strictObject({ project: relativePath, entries: z.array(file).min(1) })),
})
const source = 'examples/catalog.json'
const required = [
  'rendering/terrain/valley',
  'rendering/sky/sunset',
  'rendering/sky/storm',
  'rendering/sky/alien',
  'rendering/water/calm',
  'rendering/water/shore',
  'passage',
  'deskwar/gather',
]

/** The two deskwar imports otherwise point at an installed .d.ts. Resolve
 * inherited paths relative to their original base before moving the config. */
function analysisConfig(api: API, root: string, config: string, modules: ModuleEntry[], temp: string) {
  const { options } = api.parseConfigFile(config)
  const { pathsBasePath = dirname(config), paths = {} } = options as {
    pathsBasePath?: string
    paths?: Record<string, string[]>
  }
  const mapped = Object.fromEntries(
    Object.entries(paths).map(([key, values]) => [
      key,
      values.map((value) => resolve(pathsBasePath, value)),
    ]),
  )
  for (const path of ['everlight-engine/composition', 'everlight-engine/gameplay']) {
    const module = modules.find((item) => item.path === path)
    if (!module) invalid(source, 'Missing public module ' + path)
    mapped[path] = [resolve(root, module.source)]
  }
  const path = join(temp, 'tsconfig.json')
  writeFileSync(path, JSON.stringify({ extends: config, compilerOptions: { paths: mapped } }))
  return path
}

function firstSentence(text: string) {
  const comment = /^\s*\/\*\*([\s\S]*?)\*\//.exec(text)?.[1]
  return comment
    ?.replace(/^\s*\*/gm, '')
    .split('@')[0]
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?]) /)[0]
}

export type Surface = Pick<CurrentIndex, 'functions' | 'types' | 'constants' | 'modules'>

export function collectCatalog(api: API, root: string, surface: Surface, release: boolean) {
  const entries: Entry[] = []
  const sites: Site[] = []
  if (!release && !existsSync(join(root, source))) return { entries, sites }
  const text = readFileSync(inputPath(root, source, 'examples', source), 'utf8')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    invalid(source + ':1', 'Invalid JSON')
  }
  const result = manifest.safeParse(json)
  if (!result.success) invalid(source + ':1', result.error.message, 'config')
  const names = new Set<string>()
  const ids = new Set<string>()
  const paths = publicPaths(surface)
  const numbers = new Map<string, number>()
  function record(site: Site) {
    const key = location(site.at)
    const previous = numbers.get(key)
    if (previous !== undefined) {
      if (JSON.stringify(site) !== JSON.stringify(sites[previous])) invalid(key, 'Conflicting site')
      return previous
    }
    numbers.set(key, sites.length)
    return sites.push(site) - 1
  }
  const subject = (key: string) =>
    source + ':' + text.slice(0, Math.max(0, text.indexOf(JSON.stringify(key)))).split('\n').length
  for (const group of result.data.projects) {
    const config = inputPath(root, group.project, 'examples', subject(group.project))
    if (names.has(group.project.toLowerCase()))
      invalid(subject(group.project), 'Duplicate project', 'duplicate')
    names.add(group.project.toLowerCase())
    const temp =
      group.project === 'examples/deskwar/tsconfig.json'
        ? mkdtempSync(join(tmpdir(), 'catalog-'))
        : undefined
    try {
      const path = temp ? analysisConfig(api, root, config, surface.modules, temp) : config
      using snapshot = api.updateSnapshot({ openProjects: [path] })
      const project = snapshot.getProject(path)
      if (!project) invalid(subject(group.project), 'Cannot open ' + group.project, 'config')
      const problems = project.program.getConfigFileParsingDiagnostics()
      if (problems.length) invalid(subject(group.project), problems[0].text, 'config')
      for (const item of group.entries) {
        const origin = subject(item.file)
        const entry = dirname(group.project) + '/' + item.file
        const filename = inputPath(root, entry, 'examples', origin)
        if (names.has(entry.toLowerCase())) invalid(origin, 'Duplicate file ' + entry, 'duplicate')
        names.add(entry.toLowerCase())
        if (!item.file.endsWith('.scene.ts') && !(item.export && item.id))
          invalid(origin, 'Non-scene entries require id and export')
        const id = item.id ?? entry.slice('examples/'.length, -'.scene.ts'.length)
        if (!exampleId.safeParse(id).success || ids.has(id))
          invalid(origin, 'Invalid or duplicate id ' + id)
        ids.add(id)
        const variants = ['default', ...item.variants.sort(compareKeys)]
        if (new Set(variants).size !== variants.length) invalid(origin, 'Duplicate variant ' + id)
        const name = item.export ?? 'default'
        const file = project.program.getSourceFile(filename)
        if (!file || !project.rootFiles.includes(filename))
          invalid(origin, 'Not a project entry ' + entry)
        const module = project.checker.getSymbolAtLocation(file)
        const exported =
          module && project.checker.getExportsOfModule(module).find((s) => s.name === name)
        const declaration =
          exported && originalSymbol(project.checker, exported).valueDeclaration?.resolve()
        if (!declaration) invalid(entry + ':1', 'Missing exported value ' + name, 'symbol')
        const declared = declaration.getSourceFile()
        // JSDoc on an exported const belongs to the statement enclosing the declaration.
        const statement =
          declaration.kind === SyntaxKind.VariableDeclaration ? declaration.parent.parent : declaration
        const summary =
          firstSentence(file.text) ||
          firstSentence(declared.text.slice(statement.pos, statement.getStart(declared))) ||
          id
        entries.push({
          id,
          project: group.project,
          entry,
          export: name,
          summary,
          variants,
          ...traceEntry(root, project, surface, paths, declaration, record),
        })
      }
    } finally {
      if (temp) rmSync(temp, { recursive: true, force: true })
    }
  }
  if (release)
    for (const id of required) if (!ids.has(id)) invalid(source + ':1', 'Required example missing ' + id)
  const order = sites.map((_, i) => i).sort((a, b) => compareAt(sites[a].at, sites[b].at))
  const newId: number[] = []
  order.forEach((old, i) => {
    newId[old] = i
  })
  for (const entry of entries) {
    for (const route of entry.routes) {
      route.site = newId[route.site]
      route.through = route.through.map((i) => newId[i])
    }
    entry.routes.sort((a, b) => a.site - b.site || compareChain(a.through, b.through))
  }
  return { entries: entries.sort((a, b) => compareKeys(a.id, b.id)), sites: order.map((i) => sites[i]) }
}

function compareChain(a: number[], b: number[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}
