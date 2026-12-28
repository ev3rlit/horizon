import { z } from 'zod'
import { declarationSource, projectDigest, readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject, type ProjectPlan } from 'everlight-engine/modeling'
import { attempt, type Result, type SourcePath } from 'everlight-engine/result'
import {
  budget,
  canonical,
  compare,
  deepFreeze,
  digest,
  hash,
  parse,
  policy,
  recipeSchema,
  reject,
  size,
  take,
  type Limits,
  type Recipe,
} from './schema.js'
import { link } from './graph.js'

const file = z.strictObject({ path: z.string(), text: z.string() })
const raw = z.strictObject({ entry: z.string(), files: z.array(file) })
const envelope = raw.extend({
  kind: z.literal('procedural-world-package'),
  version: z.literal(1),
  files: z.array(file.extend({ digest: hash })),
  lock: z.strictObject({
    profile: z.literal('world@1'),
    operations: z.record(z.string(), hash),
    source: hash,
  }),
})
export type Delivery = z.infer<typeof envelope>
export type WorldInput =
  { entry: string; files: readonly { path: string; text: string }[] } | { packageText: string }
export type WorldSource = Readonly<{
  recipe: Recipe
  limits: Limits
  content: string
  order: readonly string[]
  delivery: Delivery
  span: ReturnType<typeof declarationSource>['span']
  models: Readonly<Record<string, ProjectPlan>>
}>
const invalidUnicode = /[\uD800-\uDFFF]/u
function logical(path: string, p: Limits) {
  budget(p, 'pathBytes', size(path), [path.slice(0, 512)])
  if (
    invalidUnicode.test(path) ||
    /[\\:\0]/.test(path) ||
    path.split('/').some((s) => !s || s === '.' || s === '..')
  )
    reject('path', [], { file: path })
}
function read(text: string, path: string) {
  if (invalidUnicode.test(text)) reject('schema', [], { file: path })
  const source = declarationSource(text, path.endsWith('.yaml') ? 'yaml' : 'json', path)
  const raw = source.read()
  if (!raw.ok) {
    const first = source.diagnose(raw.error)[0]
    reject(
      'schema',
      [],
      { file: path, line: first?.start.line ?? 1, column: first?.start.column ?? 1 },
      'validation',
      raw.error,
    )
  }
  return { source, value: raw.value }
}
function model(text: string, path: string) {
  const files = readModelProjectSync({ packageText: text })
  if (!files.ok) reject('schema', [], { file: path }, 'validation', files.error)
  const plan = compileModelProject(files.value)
  if (!plan.ok) reject('operation', [], { file: path }, 'compile', plan.error)
  return plan.value
}
function parseWorld(input: WorldInput, p: Limits, previous?: WorldSource): WorldSource {
  let body: z.infer<typeof raw> | Delivery
  if ('packageText' in input) {
    const { packageText } = parse(z.strictObject({ packageText: z.string() }), input)
    budget(p, 'packageBytes', size(packageText))
    body = parse(envelope, read(packageText, 'package.json').value)
  } else body = parse(raw, input)
  const { entry } = body
  logical(entry, p)
  if (!/\.world\.(json|yaml)$/.test(entry)) reject('path', ['entry'], { file: entry })
  budget(p, 'files', body.files.length)
  const aliases = new Set<string>()
  let bytes = 0
  const files = body.files
    .map((f) => {
      logical(f.path, p)
      const key = f.path.normalize('NFC').toLowerCase()
      if (aliases.has(key)) reject('duplicate', [], { file: f.path })
      aliases.add(key)
      const count = size(f.text)
      budget(p, 'totalBytes', (bytes += count), [f.path])
      if (f.path === entry) budget(p, 'rootBytes', count, [entry])
      if (invalidUnicode.test(f.text)) reject('schema', [], { file: f.path })
      const digest =
        previous?.delivery.files.find((x) => x.path === f.path && x.text === f.text)?.digest ??
        projectDigest(f.text)
      if ('digest' in f && digest !== f.digest) reject('digest', [], { file: f.path })
      return { path: f.path, text: f.text, digest }
    })
    .sort((a, b) => compare(a.path, b.path))
  const byPath = new Map(files.map((f) => [f.path, f]))
  const root = byPath.get(entry)
  if (!root) reject('reference', ['entry'], { file: entry })
  const source = digest([entry, files.map((f) => [f.path, f.digest])])
  if ('lock' in body && body.lock.source !== source) reject('digest', ['lock', 'source'])
  const parsed = read(root.text, entry)
  const recipe = parse(recipeSchema, parsed.value) as Recipe
  const graph = link(recipe, p)
  if ('lock' in body && canonical(body.lock.operations) !== canonical(graph.operations))
    reject('digest', ['lock', 'operations'])
  const lock = { profile: 'world@1' as const, operations: graph.operations, source }
  const delivery = deepFreeze<Delivery>({
    kind: 'procedural-world-package',
    version: 1,
    entry,
    files,
    lock,
  })
  const models: Record<string, ProjectPlan> = Object.create(null)
  const used = new Set([entry])
  const dir = entry.slice(0, entry.lastIndexOf('/') + 1)
  for (const [id, a] of Object.entries(recipe.assets)) {
    logical(a.path, p)
    const path = dir + a.path
    const asset = byPath.get(path)
    if (!asset || path === entry) reject('reference', ['assets', id, 'path'], { file: path })
    if (a.digest !== asset.digest) reject('digest', ['assets', id, 'digest'], { file: path })
    used.add(path)
    models[id] =
      previous?.recipe.assets[id]?.digest === a.digest ? previous.models[id] : model(asset.text, path)
  }
  for (const { path } of files)
    if (!used.has(path)) reject('reference', [], { file: path, reason: 'unused' })
  for (const [i, n] of recipe.nodes.entries()) {
    if (n.op !== 'rig@1') continue
    const plan = models[n.args.asset]
    const valid = plan.validate({ ...plan.source.root.values, ...n.args.values })
    if (!valid.ok)
      reject(
        'schema',
        ['nodes', i, 'args', 'values', ...valid.error.path],
        { node: n.id },
        'compile',
        valid.error,
      )
  }
  return Object.freeze({
    recipe: deepFreeze(recipe),
    limits: p,
    content: digest(recipe),
    delivery,
    order: graph.order,
    models: Object.freeze(models),
    span: parsed.source.span,
  })
}
/** Decode a complete virtual file snapshot or locked, self-contained package without host I/O. */
export function readWorldRecipe(
  input: WorldInput,
  overrides: Partial<Limits> = {},
): Result<WorldSource> {
  return attempt(() => parseWorld(input, policy(overrides)), 'validation', 'pw.schema')
}
/** Return a validated portable delivery without mutating the source text or model package. */
export function packWorldRecipe(source: WorldSource): Result<Delivery> {
  return attempt(
    () => {
      budget(source.limits, 'packageBytes', size(JSON.stringify(source.delivery)))
      return source.delivery
    },
    'validation',
    'pw.schema',
  )
}
export function reparse(source: WorldSource, text: string) {
  const { entry, files } = source.delivery
  return parseWorld(
    { entry, files: files.map((f) => ({ path: f.path, text: f.path === entry ? text : f.text })) },
    source.limits,
    source,
  )
}
export function textOf(source: WorldSource) {
  return source.delivery.files.find((f) => f.path === source.delivery.entry)!.text
}
export function pathOf(recipe: Recipe, node: string, path: SourcePath): SourcePath {
  const index = recipe.nodes.findIndex((n) => n.id === node)
  if (index < 0) reject('reference', [], { node })
  return ['nodes', index, 'args', ...path]
}
export { take }
