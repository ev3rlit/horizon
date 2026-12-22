import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { type SourcePath } from '../result.js'
import { address, readCatalog, type Catalog, type CatalogEntry } from './catalog.js'
import { language, message, messageSchema, messageRefSchema, problem } from './message.js'

export const localizedFields: Readonly<Record<string, readonly string[]>> = freeze({
  item: ['name', 'description'],
  quest: ['title', 'description'],
  button: ['label'],
  progress: ['label'],
  text: ['value'],
  subtitle: ['text'],
})
export type SourceDocument = {
  package: string
  locale: string
  file?: string
  objects: unknown[]
  fields?: Record<string, string[]>
}
export interface ExtractionOptions {
  assignIds?: boolean
  moves?: { from: { object: string; field: string }; to: { object: string; field: string } }[]
}
const documentSchema = z.strictObject({
  package: id,
  locale: language,
  file: z.string().optional(),
  objects: z.array(z.unknown()),
  fields: z.record(id, z.array(id)).optional(),
})
type RecordData = Record<string, unknown>
function record(value: unknown, at: SourcePath): RecordData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) problem('object', at)
  return value as RecordData
}

/** Extract one complete package at a time. Locations are diagnostics only.
 * Save the returned authoring document to persist newly assigned widget IDs. */
export function extractCatalog(
  input: SourceDocument,
  previous?: Catalog,
  options: ExtractionOptions = {},
) {
  checkTree(input)
  const document = structuredClone(documentSchema.parse(input))
  const prior = previous ? readCatalog(previous) : undefined
  if (prior && (prior.package !== document.package || prior.locale !== document.locale))
    problem('package', ['package'])
  const schemas = { ...localizedFields, ...document.fields }
  const reserved = new Set<string>(),
    known = new Set<string>(),
    owners = new Set<string>()
  const old = new Map<string, CatalogEntry>()
  for (const row of prior?.entries ?? []) {
    old.set(address(row.object, row.field), row)
    known.add(row.id)
    reserved.add(row.object)
  }
  for (const [i, { from, to }] of (options.moves ?? []).entries()) {
    const key = address(from.object, from.field),
      target = address(to.object, to.field)
    const row = old.get(key)
    if (!row || old.has(target)) problem('move', ['moves', i])
    old.delete(key)
    old.set(target, { ...row, ...to })
  }
  const nodes: { data: RecordData; path: SourcePath }[] = []
  function visit(items: unknown[], path: SourcePath) {
    items.forEach((item, i) => {
      const at = [...path, i]
      const data = record(item, at)
      if (data.id !== undefined) reserved.add(id.parse(data.id))
      nodes.push({ data, path: at })
      if (data.children !== undefined) {
        if (!Array.isArray(data.children)) problem('children', [...at, 'children'])
        visit(data.children, [...at, 'children'])
      }
    })
  }
  visit(document.objects, ['objects'])
  let auto = 0,
    serial = 0
  function widgetId() {
    while (reserved.has('widget_' + ++auto)) {
      /* skip saved and retired owners */
    }
    return 'widget_' + auto
  }
  function messageId() {
    let key: string
    do {
      key = 'loc_' + String(++serial).padStart(4, '0')
    } while (known.has(key))
    return key
  }
  const current = new Map<string, CatalogEntry>()
  const references: { slot: string; path: SourcePath }[] = []
  for (const { data, path } of nodes) {
    const kind = data.kind
    if (typeof kind !== 'string' || !Object.hasOwn(schemas, kind)) continue
    if (typeof data.id === 'string') {
      if (owners.has(data.id)) problem('duplicate', [...path, 'id'])
      owners.add(data.id)
    }
    for (const field of schemas[kind]) {
      if (!Object.hasOwn(data, field)) continue
      const value = data[field],
        at = [...path, field]
      if (value && typeof value === 'object') {
        const node = record(value, at)
        if (node.kind === 'frame' || node.kind === 'state' || node.kind === 'runtimeText') continue
        if (node.kind === 'messageRef') {
          const ref = messageRefSchema.parse(value)
          references.push({ slot: address(ref.object, ref.field), path: at })
          continue
        }
      }
      const result = messageSchema.safeParse(typeof value === 'string' ? message(value) : value)
      if (!result.success) problem('message', at)
      if (data.id === undefined) {
        if (!options.assignIds) problem('identity', at)
        data.id = widgetId()
      }
      const object = id.parse(data.id)
      const slot = address(object, field)
      if (current.has(slot)) problem('duplicate', at)
      const { text, args } = result.data
      const before = old.get(slot)
      const changed =
        before && (!sameData(text, before.source.text) || !sameData(args, before.source.args))
      const history = before ? [...before.history, ...(changed ? [before.source] : [])] : []
      current.set(slot, {
        id: before?.id ?? messageId(),
        object,
        field,
        source: { text, args, revision: history.length + 1 },
        history,
        ...(document.file !== undefined && { file: document.file }),
        path: at,
        ...(typeof data.note === 'string' && { note: data.note }),
        retired: false,
        translations: !changed
          ? (before?.translations ?? {})
          : Object.fromEntries(
              Object.entries(before.translations).map(([locale, entry]) => [
                locale,
                { ...entry, status: 'needsReview' },
              ]),
            ),
      })
    }
  }
  for (const ref of references)
    if (!current.has(ref.slot)) problem('reference', ref.path, { slot: ref.slot })
  const entries = [...current.values()]
  for (const [key, row] of old) if (!current.has(key)) entries.push({ ...row, retired: true })
  const revision = prior ? prior.revision + Number(!sameData(entries, prior.entries)) : 1
  const catalog = readCatalog({
    version: 1,
    package: document.package,
    locale: document.locale,
    revision,
    entries,
  })
  return { catalog, document }
}
