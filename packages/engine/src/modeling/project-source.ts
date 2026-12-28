/** In-memory model authoring. Only hosts resolve physical identities and perform file I/O. */
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { z } from 'zod'
import { DependencyCycle, executionOrder } from '../composition/graph.js'
import { checkTree, freeze } from '../declarations.js'
import { declarationSource, type SourceSpan } from '../diagnostics.js'
import {
  asIssue,
  attempt,
  EngineFault,
  err,
  issue,
  type ErrorContext,
  type Result,
  type SourcePath,
} from '../result.js'
import {
  modelModuleSchema,
  modelPackageSchema,
  modelProjectSchema,
  projectFilesSchema,
  type ProjectRoot,
  type ProjectModule,
  type ProjectFile,
  type ProjectControl,
} from './project-schema.js'
export type { ProjectRoot, ProjectModule, ProjectFile, ProjectControl } from './project-schema.js'

export type ProjectSnapshot =
  Readonly<{ entry: string; files: readonly ProjectFile[] }> | Readonly<{ packageText: string }>

export const projectLimits = Object.freeze({
  files: 128,
  fileBytes: 1048576,
  sourceBytes: 3 * 1048576,
  packageBytes: 4 * 1048576,
  pathBytes: 512,
  moduleDepth: 32,
  nodes: 250000,
  depth: 64,
  callDepth: 32,
  operationNodes: 250000,
  totalNodes: 1000000,
  groups: 1024,
  outputs: 8192,
  instances: 4096,
  rows: 1000000,
  samples: 262144,
  axis: 4096,
  vertices: 524288,
  triangles: 524288,
  placedTriangles: 2097152,
  bytes: 32 * 1048576,
  workingBytes: 96 * 1048576,
})
export type ProjectLimits = { readonly [K in keyof typeof projectLimits]: number }

export type ProjectSource = Readonly<{
  entry: string
  files: readonly ProjectFile[]
  root: ProjectRoot
  modules: Readonly<Record<string, ProjectModule>>
  digests: Readonly<Record<string, string>>
  digest: string
  contentId: string
  limits: ProjectLimits
  resolve(ownerPath: string, alias: string): string
  span(file: string, path: SourcePath): Result<SourceSpan>
}>

const encoder = new TextEncoder()
export const projectDigest = (text: string) => 'sha256:' + bytesToHex(sha256(encoder.encode(text)))
const fail = (code: string, file: string, path: SourcePath, context: ErrorContext = {}): never => {
  throw new EngineFault(
    issue(code, { phase: 'validation', kind: 'rejection', path, context: { file, ...context } }),
  )
}
const checked = <T>(r: Result<T>): T => {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
function limit(limits: ProjectLimits, key: keyof ProjectLimits, count: number, file: string) {
  if (count > limits[key])
    fail('model.project.limit', file, [], { budget: key, count, limit: limits[key] })
}
function policy(options: Partial<ProjectLimits>): ProjectLimits {
  checkTree(options)
  const out = { ...projectLimits } as Record<string, number>
  for (const [key, value] of Object.entries(options)) {
    if (!Object.hasOwn(out, key) || !Number.isSafeInteger(value) || value < 0 || value > out[key])
      fail('model.project.limit', '', [], { budget: key, count: value, limit: out[key] ?? 0 })
    out[key] = value
  }
  return Object.freeze(out) as ProjectLimits
}
// UTF-8 order agrees with the capability package's Unicode scalar order.
function compare(a: string, b: string) {
  const x = encoder.encode(a),
    y = encoder.encode(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]
  return x.length - y.length
}
const unpaired = /[\uD800-\uDFFF]/u
function logical(path: string, limits: ProjectLimits, owner = '', field: SourcePath = []) {
  const invalid = () => fail('model.project.path', owner || path, field, { path })
  if (
    !path ||
    path.normalize('NFC') !== path ||
    unpaired.test(path) ||
    /[:\\\x00-\x1F\x7F]/.test(path) ||
    !/[.](?:json|yaml)$/.test(path)
  )
    invalid()
  const parts = owner.split('/').slice(0, -1)
  for (const piece of path.split('/')) {
    if (!piece) invalid()
    if (piece === '.') continue
    if (piece === '..') {
      if (!parts.length) invalid()
      parts.pop()
    } else parts.push(piece)
  }
  const result = parts.join('/')
  if (!owner && path !== result) invalid()
  limit(limits, 'pathBytes', encoder.encode(result).length, owner || path)
  return result
}
function imports(doc: ProjectRoot | ProjectModule, path: string, limits: ProjectLimits) {
  return Object.fromEntries(
    Object.entries(doc.imports ?? {}).map(([alias, target]) => [
      alias,
      logical(target, limits, path, ['imports', alias]),
    ]),
  )
}
type Origins = Map<string, ReturnType<typeof declarationSource>>
function parse<T>(file: ProjectFile, schema: z.ZodType<T>, limits: ProjectLimits, origins: Origins) {
  const { path, text } = file
  const src = declarationSource(text, path.endsWith('.json') ? 'json' : 'yaml', path)
  origins.set(path, src)
  try {
    const raw = checked(src.read())
    checkTree(raw, limits.nodes, limits.depth)
    if (raw && typeof raw === 'object' && 'version' in raw && raw.version !== 1)
      fail('model.project.version', path, ['version'], { expected: 1 })
    return freeze(schema.parse(raw))
  } catch (e) {
    const reason = asIssue(e, 'validation', 'declaration.invalid')
    const loc = src.span(reason.path)
    throw new EngineFault(
      issue(reason.code, {
        ...reason,
        context: { ...reason.context, file: path, ...(loc.ok && { span: loc.value }) },
      }),
    )
  }
}
function fileSize(file: ProjectFile, limits: ProjectLimits) {
  logical(file.path, limits)
  if (unpaired.test(file.text)) fail('declaration.invalid', file.path, [], { reason: 'utf8' })
  const bytes = encoder.encode(file.text).length
  limit(limits, 'fileBytes', bytes, file.path)
  return bytes
}
/** Resolve direct logical imports before a host authorizes and snapshots each physical file. */
export function readProjectImports(file: ProjectFile): Result<Record<string, string>> {
  return attempt(
    () => {
      checkTree(file)
      fileSize(file, projectLimits)
      const doc = parse(file, z.union([modelProjectSchema, modelModuleSchema]), projectLimits, new Map())
      return imports(doc, file.path, projectLimits)
    },
    'validation',
    'declaration.invalid',
  )
}

function validateRoot(
  root: ProjectRoot,
  entry: string,
  modules: ProjectSource['modules'],
  aliases: Record<string, string>,
) {
  const check = (id: string, value: number, control: ProjectControl, path: SourcePath) => {
    if (value < control.min || value > control.max || (value - control.min) % control.step !== 0)
      fail('schema.invalid', entry, path, {
        id,
        value,
        min: control.min,
        max: control.max,
        step: control.step,
      })
  }
  for (const key of Object.keys(root.values)) {
    if (!Object.hasOwn(root.inputs, key)) fail('schema.invalid', entry, ['values', key])
  }
  for (const [key, definition] of Object.entries(root.inputs)) {
    if (!Object.hasOwn(root.values, key)) fail('schema.invalid', entry, ['values', key])
    let control: ProjectControl
    if ('use' in definition) {
      const [alias, target] = definition.use.split('.')
      const def = modules[aliases[alias]]?.controls?.[target]
      if (!def)
        return fail('model.project.reference', entry, ['inputs', key, 'use'], { name: definition.use })
      control = def
    } else control = definition
    check(key, control.default, control, ['inputs', key, 'default'])
    check(key, root.values[key], control, ['values', key])
  }
}

type State = {
  origins: Origins
  aliases: Map<string, Record<string, string>>
  bytes: number
}
const checkedSources = new WeakMap<ProjectSource, State>()
function source(
  entry: string,
  files: readonly ProjectFile[],
  root: ProjectRoot,
  modules: ProjectSource['modules'],
  digests: ProjectSource['digests'],
  limits: ProjectLimits,
  state: State,
): ProjectSource {
  validateRoot(root, entry, modules, state.aliases.get(entry)!)
  // Exact canonical field order. Paths have mandatory extensions so none is an integer-like key.
  const { definitions, vocabulary } = root.lock
  const sorted = Object.fromEntries(
    Object.keys(root.lock.modules)
      .sort(compare)
      .map((path) => [path, digests[path]]),
  )
  const contentId = projectDigest(
    JSON.stringify({ library: root.library, lock: { definitions, modules: sorted, vocabulary } }),
  )
  let hash: string | undefined
  const value: ProjectSource = Object.freeze({
    entry,
    root,
    files: freeze(files),
    modules: freeze(modules),
    digests: freeze(digests),
    limits,
    contentId,
    get digest() {
      return (hash ??= projectDigest(checked(packModelProject(value))))
    },
    resolve(file: string, alias: string) {
      const table = state.aliases.get(file)
      if (!table || !Object.hasOwn(table, alias))
        return fail('model.project.reference', file, ['imports', alias])
      return table[alias]
    },
    span(file: string, path: SourcePath) {
      return (
        state.origins.get(file)?.span(path) ??
        err(issue('model.project.missing', { phase: 'validation', path, context: { file } }))
      )
    },
  })
  checkedSources.set(value, state)
  return value
}
function read(snapshot: ProjectSnapshot, limits: ProjectLimits) {
  checkTree(snapshot)
  let body
  if ('packageText' in snapshot) {
    const { packageText } = z.strictObject({ packageText: z.string() }).parse(snapshot)
    limit(limits, 'packageBytes', encoder.encode(packageText).length, '')
    if (unpaired.test(packageText)) fail('declaration.invalid', '', [])
    body = parse(
      { path: 'package.json', text: packageText },
      modelPackageSchema,
      projectLimits,
      new Map(),
    )
  } else body = projectFilesSchema.parse(snapshot)
  const { entry } = body
  logical(entry, limits)
  limit(limits, 'files', body.files.length, entry)
  const files = body.files
    .map(({ path, text }) => ({ path, text }))
    .sort((a, b) => compare(a.path, b.path))
  const duplicates = new Set<string>()
  const digests: Record<string, string> = {}
  let bytes = 0
  for (const file of files) {
    bytes += fileSize(file, limits)
    limit(limits, 'sourceBytes', bytes, file.path)
    const key = file.path.toLowerCase().normalize('NFC')
    if (duplicates.has(key)) fail('model.project.path', file.path, [], { reason: 'duplicate' })
    duplicates.add(key)
    digests[file.path] = projectDigest(file.text)
  }
  const rootFile = files.find((f) => f.path === entry)
  if (!rootFile) return fail('model.project.missing', entry, [])
  const origins: Origins = new Map()
  const aliases = new Map<string, Record<string, string>>()
  const root = parse(rootFile, modelProjectSchema, limits, origins)
  const modules: Record<string, ProjectModule> = {}
  const graph = new Map<string, string[]>()
  for (const file of files) {
    const path = file.path
    if (path !== entry) {
      if (digests[path] !== root.lock.modules[path])
        fail('model.project.lock', entry, ['lock', 'modules', path], {
          actual: digests[path],
          expected: root.lock.modules[path] ?? null,
        })
      const mod = parse(file, modelModuleSchema, limits, origins)
      const names = new Set<string>()
      for (const field of ['functions', 'controls', 'presets', 'finishes'] as const) {
        for (const key of Object.keys(mod[field] ?? {})) {
          if (names.has(key))
            fail('model.project.reference', path, [field, key], { reason: 'duplicate' })
          names.add(key)
        }
      }
      if (!names.size) fail('schema.invalid', path, [], { reason: 'empty module' })
      modules[path] = mod
    }
    const edges = imports(path === entry ? root : modules[path], path, limits)
    for (const [name, target] of Object.entries(edges)) {
      if (!Object.hasOwn(digests, target))
        fail('model.project.missing', path, ['imports', name], { target })
    }
    aliases.set(path, edges)
    graph.set(path, Object.values(edges).sort(compare))
  }
  for (const path of Object.keys(root.lock.modules)) {
    if (path === entry || !Object.hasOwn(modules, path))
      fail('model.project.lock', entry, ['lock', 'modules', path])
  }
  const depths = new Map<string, number>([[entry, 0]])
  try {
    for (const path of executionOrder(graph).reverse()) {
      const depth = depths.get(path)
      if (depth === undefined)
        return fail('model.project.lock', entry, ['lock', 'modules', path], { reason: 'unreachable' })
      limit(limits, 'moduleDepth', depth, path)
      for (const next of graph.get(path)!) depths.set(next, Math.max(depth + 1, depths.get(next) ?? 0))
    }
  } catch (e) {
    if (e instanceof DependencyCycle)
      fail('model.project.cycle', e.cycle[0], ['imports'], { cycle: e.cycle })
    throw e
  }
  const result = source(entry, files, root, modules, digests, limits, { origins, aliases, bytes })
  checked(packModelProject(result))
  return result
}
/** Read a frozen, already authorized snapshot. There is no ambient file or network lookup. */
export function readModelProjectSync(
  snapshot: ProjectSnapshot,
  limits: Partial<ProjectLimits> = {},
): Result<ProjectSource> {
  return attempt(() => read(snapshot, policy(limits)), 'validation', 'declaration.invalid')
}
export async function readModelProject(
  snapshot: ProjectSnapshot,
  limits: Partial<ProjectLimits> = {},
): Promise<Result<ProjectSource>> {
  return readModelProjectSync(snapshot, limits)
}
/** Pack only a source whose complete lock and original texts were validated together. */
export function packModelProject(value: ProjectSource): Result<string> {
  return attempt(
    () => {
      if (!checkedSources.has(value)) fail('model.project.lock', '', [], { reason: 'unverified' })
      const { entry, files, limits } = value
      const encoded = JSON.stringify({ entry, files, kind: 'modeling.package', version: 1 }) + '\n'
      limit(limits, 'packageBytes', encoder.encode(encoded).length, entry)
      return encoded
    },
    'validation',
    'declaration.invalid',
  )
}
/** Replace only the requested scalar ranges, preserving untouched files, comments and line endings.
 * The document compiler checks dynamic bounds and cross-field constraints before accepting a candidate. */
export function setProjectValues(
  value: ProjectSource,
  changes: Record<string, number>,
): Result<ProjectSource> {
  return attempt(
    () => {
      const state = checkedSources.get(value)
      if (!state) return fail('model.project.lock', '', [], { reason: 'unverified' })
      checkTree(changes)
      const { entry, files, modules, limits } = value
      const old = files.find((f) => f.path === entry)!
      const edits = []
      for (const [field, n] of Object.entries(changes)) {
        if (!Object.hasOwn(value.root.inputs, field) || !Number.isSafeInteger(n))
          fail('schema.invalid', entry, ['values', field])
        if (Object.is(value.root.values[field], n)) continue
        const { start, end } = checked(value.span(entry, ['values', field]))
        edits.push({ start: start.offset, end: end.offset, text: Object.is(n, -0) ? '-0' : String(n) })
      }
      if (!edits.length) return value
      let text = old.text
      for (const edit of edits.sort((a, b) => b.start - a.start))
        text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
      const next = { path: entry, text }
      const bytes = state.bytes - encoder.encode(old.text).length + fileSize(next, limits)
      limit(limits, 'sourceBytes', bytes, entry)
      const origins = new Map(state.origins)
      const root = parse(next, modelProjectSchema, limits, origins)
      const edited = source(
        entry,
        files.map((f) => (f === old ? next : f)),
        root,
        modules,
        { ...value.digests, [entry]: projectDigest(text) },
        limits,
        { ...state, origins, bytes },
      )
      checked(packModelProject(edited))
      return edited
    },
    'validation',
    'declaration.invalid',
  )
}

/** Only the reader can associate an immutable source with verified text, hashes and locations. */
export function isProjectSource(value: unknown): value is ProjectSource {
  return typeof value === 'object' && value !== null && checkedSources.has(value as ProjectSource)
}
/** A compile-time policy can tighten a host's existing limits, never replace or raise them. */
export function limitProjectSource(
  value: ProjectSource,
  limits: Partial<ProjectLimits> = {},
): Result<ProjectSource> {
  return attempt(
    () => {
      if (!isProjectSource(value)) return fail('model.project.lock', '', [], { reason: 'unverified' })
      checkTree(limits)
      const { entry, files } = value
      const options = policy({ ...value.limits, ...limits })
      let changed = false
      for (const key of Object.keys(options) as (keyof ProjectLimits)[]) {
        if (options[key] > value.limits[key])
          fail('model.project.limit', entry, [], {
            budget: key,
            count: options[key],
            limit: value.limits[key],
          })
        if (options[key] !== value.limits[key]) changed = true
      }
      return changed ? read({ entry, files }, options) : value
    },
    'validation',
    'declaration.invalid',
  )
}
