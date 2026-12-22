import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { compilePattern, language, parameters, pattern, problem, validatePattern } from './message.js'

const revision = z.int().positive()
const source = z.strictObject({ revision, text: pattern, args: parameters })
const status = z.enum(['approved', 'needsReview'])
const translated = z.strictObject({ sourceRevision: revision, text: pattern, status })
const identity = { id, object: id, field: id }
const origin = {
  file: z.string().optional(),
  path: z.array(z.union([z.string(), z.int().nonnegative()])),
  note: z.string().optional(),
}
const entry = z.strictObject({
  ...identity,
  ...origin,
  source,
  history: z.array(source),
  retired: z.boolean(),
  translations: z.record(language, translated),
})
export const catalogSchema = z.strictObject({
  version: z.literal(1),
  package: id,
  locale: language,
  revision,
  entries: z.array(entry),
})
const row = z.strictObject({
  ...identity,
  ...origin,
  sourceRevision: revision,
  source: pattern,
  args: parameters,
  translation: pattern.optional(),
  status: status.optional(),
})
export const translationSheetSchema = z.strictObject({
  version: z.literal(1),
  package: id,
  locale: language,
  revision,
  rows: z.array(row),
})
export type Catalog = z.infer<typeof catalogSchema>
export type CatalogEntry = Catalog['entries'][number]
export type TranslationSheet = z.infer<typeof translationSheetSchema>

export const address = (object: string, field: string) => object + '.' + field
export function readCatalog(input: unknown): Catalog {
  checkTree(input)
  const data = catalogSchema.parse(input)
  const ids = new Set<string>(),
    slots = new Set<string>()
  for (const [i, row] of data.entries.entries()) {
    const at = ['entries', i]
    const slot = address(row.object, row.field)
    if (ids.has(row.id) || slots.has(slot)) problem('duplicate', at, { slot })
    ids.add(row.id)
    slots.add(slot)
    for (const [j, item] of [...row.history, row.source].entries()) {
      if (item.revision !== j + 1) problem('revision', [...at, 'source', 'revision'])
      compilePattern(data.locale, item.text, item.args, [...at, 'source', j])
    }
    for (const [locale, translated] of Object.entries(row.translations)) {
      const path = [...at, 'translations', locale]
      const rev = translated.sourceRevision
      const current = rev === row.source.revision
      if (
        locale === data.locale ||
        rev > row.source.revision ||
        (!current && translated.status === 'approved')
      )
        problem('revision', path)
      validatePattern(translated.text, (current ? row.source : row.history[rev - 1]).args, path)
    }
  }
  return freeze(data)
}

export function exportTranslations(input: Catalog, locale: string): TranslationSheet {
  const data = readCatalog(input)
  language.parse(locale)
  if (locale === data.locale) problem('language', ['locale'])
  const rows = data.entries
    .filter((row) => !row.retired)
    .map((row) => {
      const previous = row.translations[locale]
      return {
        id: row.id,
        object: row.object,
        field: row.field,
        ...(row.file !== undefined && { file: row.file }),
        ...(row.note !== undefined && { note: row.note }),
        path: row.path,
        sourceRevision: row.source.revision,
        source: row.source.text,
        args: row.source.args,
        ...(previous && { translation: previous.text, status: previous.status }),
      }
    })
  return structuredClone({ version: 1, package: data.package, locale, revision: data.revision, rows })
}

/** Validate the whole exchange before creating a new immutable revision.
 * The caller owns the old catalog until publication succeeds. */
export function importTranslations(input: Catalog, source: unknown): Catalog {
  const data = readCatalog(input)
  checkTree(source)
  const sheet = translationSheetSchema.parse(source)
  if (sheet.revision !== data.revision) problem('revision', ['revision'], { expected: data.revision })
  if (sheet.package !== data.package) problem('package', ['package'])
  const locale = sheet.locale
  if (locale === data.locale) problem('language', ['locale'])
  const index = new Map(data.entries.filter((row) => !row.retired).map((row) => [row.id, row]))
  const seen = new Set<string>()
  const patch = new Map<string, CatalogEntry>()
  for (const [i, line] of sheet.rows.entries()) {
    const path = ['rows', i]
    if (seen.has(line.id)) problem('duplicate', [...path, 'id'])
    seen.add(line.id)
    const row = index.get(line.id)
    if (!row || row.object !== line.object || row.field !== line.field)
      problem('reference', [...path, 'id'])
    if (
      line.sourceRevision !== row.source.revision ||
      !sameData(line.source, row.source.text) ||
      !sameData(line.args, row.source.args)
    )
      problem('revision', [...path, 'sourceRevision'])
    if (line.translation === undefined && line.status === undefined) continue
    if (!line.status || line.translation === undefined) problem('incomplete', path)
    compilePattern(locale, line.translation, row.source.args, [...path, 'translation'])
    const next = { sourceRevision: line.sourceRevision, text: line.translation, status: line.status }
    if (!sameData(row.translations[locale], next))
      patch.set(line.id, { ...row, translations: { ...row.translations, [locale]: next } })
  }
  if (!patch.size) return data
  return freeze({
    ...data,
    revision: data.revision + 1,
    entries: data.entries.map((row) => patch.get(row.id) ?? row),
  })
}
