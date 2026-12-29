/** Assemble module-backed groups without regenerating existing declarations. */
import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { modelPartSchema, modelProjectSchema, projectAlias } from './project-schema.js'
import { isProjectSource, projectDigest, type ProjectSource } from './project-source.js'
import { checked, fail, located } from './source.js'

export const modelAssemblySchema = z.strictObject({
  entry: z.string().endsWith('.json'),
  module: z.string().endsWith('.json'),
  alias: projectAlias,
  root: modelProjectSchema.omit({ groups: true, imports: true, lock: true }),
  firstSectionSize: z.int().positive().max(1024).optional(),
})
export type ModelAssembly = z.infer<typeof modelAssemblySchema>
export type ModelGroupPart = z.infer<typeof modelPartSchema>
export type ModelInsertion = Pick<ModelAssembly, 'firstSectionSize'> & { alias?: string }

function declarations(items: readonly ModelGroupPart[], alias: string, source?: ProjectSource) {
  checkTree(items)
  const groups = new Set(source?.root.groups.map((g) => g.id))
  const existing = source?.modules[source.resolve(source.entry, alias)]?.functions
  const definitions: Record<string, ModelGroupPart['definition']> = {}
  const added = located(['items'], () => modelPartSchema.array().nonempty().parse(items))
  const rows = added.map(({ definition, ...group }, i) => {
    const { id, prototype } = group
    if (groups.has(id) || (existing && Object.hasOwn(existing, id)))
      fail('project.conflict', ['items', i, 'id'], { id })
    if (
      !prototype ||
      typeof prototype !== 'object' ||
      !('call' in prototype) ||
      prototype.call !== alias + '.' + id
    )
      fail('project.reference', ['items', i, 'prototype'], { id })
    groups.add(id)
    definitions[id] = definition
    return group
  })
  return { definitions, rows }
}

/** Build a first, standalone project with only the definitions that have arrived. */
export function modelAssemblySource(assembly: ModelAssembly, items: readonly ModelGroupPart[]) {
  checkTree(assembly)
  const { entry, module, alias, root } = located(['assembly'], () => modelAssemblySchema.parse(assembly))
  const { kind, version, id, seed, library, inputs, ...rest } = root
  const { definitions, rows } = declarations(items, alias)
  const text = JSON.stringify({ kind: 'modeling.module', version: 1, id: alias, functions: definitions })
  // Keep the established JSON presentation, independent of validator property order.
  const controls = Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => {
      if ('use' in value) return [key, value]
      const { label, type, min, max, step, default: initial, ...extra } = value
      return [key, { label, type, min, max, step, default: initial, ...extra }]
    }),
  )
  const depth = entry.split('/').length - 1
  const doc = {
    kind,
    version,
    id,
    seed,
    library,
    imports: { [alias]: (depth ? '../'.repeat(depth) : './') + module },
    lock: {
      vocabulary: 'modeling.standard@1',
      definitions: 'everlight.modeling/4',
      modules: { [module]: projectDigest(text) },
    },
    inputs: controls,
    ...rest,
    groups: rows,
  }
  return {
    entry,
    files: [
      { path: entry, text: JSON.stringify(doc, null, 2) },
      { path: module, text },
    ],
  }
}

type Edit = { start: number; end: number; insert: string }
function patch(source: ProjectSource, path: string, edits: Edit[]) {
  let text = source.files.find((f) => f.path === path)!.text
  let limit = text.length
  for (const { start, end, insert } of edits.sort((a, b) => b.start - a.start)) {
    if (start < 0 || start > end || end > limit) fail('project.conflict', ['changes', path])
    text = text.slice(0, start) + insert + text.slice(end)
    limit = start
  }
  return { path, beforeDigest: source.digests[path], text }
}

function range(source: ProjectSource, file: string, path: (string | number)[]) {
  const { start, end } = checked(source.span(file, path))
  return { start: start.offset, end: end.offset }
}

function moduleEdit(source: ProjectSource, alias: string) {
  if (!isProjectSource(source)) fail('project.lock', [])
  const { entry } = source
  const module = source.resolve(entry, alias)
  if (!entry.endsWith('.json') || !module.endsWith('.json')) fail('project.format', ['imports', alias])
  return {
    module,
    changes(mod: ReturnType<typeof patch>, edits: Edit[] = []) {
      const lock = {
        ...range(source, entry, ['lock', 'modules', module]),
        insert: JSON.stringify(projectDigest(mod.text)),
      }
      return { changes: [patch(source, entry, [lock, ...edits]), mod] }
    },
  }
}

/** Replace one confirmed group function in place. The owner revalidates all callers before publication. */
export function replaceModelFunction(
  source: ProjectSource,
  alias: string,
  id: string,
  definition: ModelGroupPart['definition'],
) {
  checkTree(definition)
  const { module, changes } = moduleEdit(source, alias)
  const path = ['functions', id]
  const value = located(path, () => modelPartSchema.shape.definition.parse(definition))
  return changes(
    patch(source, module, [{ ...range(source, module, path), insert: JSON.stringify(value) }]),
  )
}

/** Append functions, group references and their lock in one checked source edit.
 * Hand-formatted gaps in the existing JSON are preserved. */
export function extendModelAssembly(
  source: ProjectSource,
  items: readonly ModelGroupPart[],
  options: ModelInsertion = {},
) {
  if (!isProjectSource(source)) fail('project.lock', [])
  const { entry, root } = source
  const aliases = Object.keys(root.imports ?? {})
  const alias = options.alias ?? (aliases.length === 1 ? aliases[0] : undefined)
  if (!alias) fail('project.reference', ['imports'])
  const { module, changes } = moduleEdit(source, alias)
  const { definitions, rows } = declarations(items, alias, source)
  const previous = source.modules[module].functions
  function append(file: string, path: string[], suffix: object, empty: boolean): Edit {
    const end = range(source, file, path).end - 1
    const json = JSON.stringify(suffix)
    if (source.files.find((f) => f.path === file)!.text[end] !== json.at(-1))
      fail('project.conflict', path)
    return { start: end, end, insert: (empty ? '' : ',') + json.slice(1, -1) }
  }
  const mod = patch(source, module, [
    previous
      ? append(module, ['functions'], definitions, !Object.keys(previous).length)
      : append(module, [], { functions: definitions }, false),
  ])
  const edits: Edit[] = []
  const count = root.groups.length
  const pretty = Math.min(rows.length, Math.max(0, (options.firstSectionSize ?? 0) - count))
  // For a compact array both insertions may share an offset. Apply the suffix first.
  if (pretty < rows.length) edits.push(append(entry, ['groups'], rows.slice(pretty), !count))
  if (pretty) {
    const end = range(source, entry, ['groups', count - 1]).end
    const insert = rows
      .slice(0, pretty)
      .map((g) => ',\n    ' + JSON.stringify(g, null, 2).replaceAll('\n', '\n    '))
      .join('')
    edits.push({ start: end, end, insert })
  }
  return changes(mod, edits)
}
