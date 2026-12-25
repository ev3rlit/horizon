/**
 * Translate game text: messages with parameters, catalogs, and export and import for translators.
 * @module
 */
import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { type ContextOperation } from '../context/compile.js'
import { call, type ContextValue, type Expression } from '../context/schema.js'
import { address, readCatalog } from './catalog.js'
import { argumentType, compilePattern, language, problem } from './message.js'

export { message, messageRef, messageSchema, messageRefSchema } from './message.js'
export type { Pattern, Parameters } from './message.js'
export {
  readCatalog,
  exportTranslations,
  importTranslations,
  catalogSchema,
  translationSheetSchema,
} from './catalog.js'
export type { Catalog, CatalogEntry, TranslationSheet } from './catalog.js'
export { extractCatalog, localizedFields } from './extract.js'
export type { SourceDocument, ExtractionOptions } from './extract.js'

export type Fallbacks = Record<string, string[]>
export interface Selection {
  id: string
  requested: string
  locale: string
  skipped: { locale: string; reason: 'missing' | 'needsReview' }[]
}
export function openMessages(source: unknown, policy: Fallbacks = {}) {
  const catalog = readCatalog(source)
  checkTree(policy)
  const fallback = freeze(z.record(language, z.array(language)).parse(policy))
  if (Object.hasOwn(fallback, catalog.locale)) problem('terminal', ['fallback', catalog.locale])
  function order(tag: string) {
    const chain = new Set<string>(),
      active = new Set<string>()
    function visit(locale: string) {
      if (active.has(locale)) problem('cycle', ['fallback', locale], { chain: [...active, locale] })
      if (active.size >= 64) problem('depth', ['fallback', locale])
      if (chain.has(locale) || locale === catalog.locale) return
      chain.add(locale)
      active.add(locale)
      if (Object.hasOwn(fallback, locale)) for (const target of fallback[locale]) visit(target)
      active.delete(locale)
    }
    visit(tag)
    return [...chain, catalog.locale]
  }
  for (const locale of Object.keys(fallback)) order(locale)
  const entries = catalog.entries.filter((entry) => !entry.retired)
  const byId = new Map(entries.map((row) => [row.id, row]))
  const bySlot = new Map(entries.map((row) => [address(row.object, row.field), row]))
  const lookup = (object: string, field: string) => {
    const row = bySlot.get(address(object, field))
    if (!row) problem('reference', [object, field])
    return row
  }
  const get = (id: string) => {
    const row = byId.get(id)
    if (!row) problem('reference', ['entries', id])
    return row
  }
  function resolve(id: string, requested: string, review = false): Selection {
    language.parse(requested)
    const entry = get(id)
    const skipped: Selection['skipped'] = []
    for (const locale of order(requested)) {
      const translation = entry.translations[locale]
      if (locale === catalog.locale || translation?.status === 'approved' || (review && translation))
        return { id, requested, locale, skipped }
      skipped.push({ locale, reason: translation ? 'needsReview' : 'missing' })
    }
    return problem('terminal', [id])
  }
  const renderers = new Map<string, ReturnType<typeof compilePattern>>()
  function format(
    id: string,
    requested: string,
    args: Record<string, ContextValue> = {},
    options: { review?: boolean } = {},
  ) {
    const chosen = resolve(id, requested, options.review)
    const key = id + '/' + chosen.locale
    let render = renderers.get(key)
    if (!render) {
      const entry = get(id)
      // Recheck an old translation against today's contract before a review preview.
      const text = entry.translations[chosen.locale]?.text ?? entry.source.text
      render = compilePattern(chosen.locale, text, entry.source.args, ['entries', id, chosen.locale])
      renderers.set(key, render)
    }
    return { ...chosen, text: render(args) }
  }
  function coverage(locale: string) {
    language.parse(locale)
    const result = { total: entries.length, approved: 0, needsReview: 0, missing: 0 }
    for (const row of entries) {
      const state =
        locale === catalog.locale ? 'approved' : (row.translations[locale]?.status ?? 'missing')
      result[state]++
    }
    return result
  }
  const operation = (id: string) => 'message.' + catalog.package + '.' + id
  const operations = entries.map((entry): ContextOperation => {
    const names = Object.keys(entry.source.args).sort()
    return {
      id: operation(entry.id),
      version: 1,
      inputs: [{ type: 'string' }, ...names.map((name) => argumentType(entry.source.args[name]))],
      output: { type: 'string' },
      evaluate([locale, ...values]) {
        return format(
          entry.id,
          locale as string,
          Object.fromEntries(names.map((name, i) => [name, values[i]])),
        ).text
      },
    }
  })
  function bind(
    object: string,
    field: string,
    locale: Expression,
    values: Record<string, Expression> = {},
  ) {
    const row = lookup(object, field)
    const names = Object.keys(row.source.args).sort()
    if (
      names.length !== Object.keys(values).length ||
      names.some((name) => !Object.hasOwn(values, name))
    )
      problem('argument', [object, field])
    return call(operation(row.id), locale, ...names.map((name) => values[name]))
  }
  return Object.freeze({
    catalog,
    fallback,
    id: (object: string, field: string) => lookup(object, field).id,
    resolve,
    format,
    coverage,
    bind,
    operations: freeze(operations),
  })
}
export type Messages = ReturnType<typeof openMessages>
