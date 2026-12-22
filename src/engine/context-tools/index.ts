import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt } from '../result.js'
import { compileContexts, inherit, set, type ContextScope } from '../context/index.js'
import { invalid } from '../context/schema.js'
import {
  openMessages,
  exportTranslations,
  importTranslations,
  type Messages,
} from '../localization/index.js'
import {
  contextDocumentSchema,
  toolRequestSchema,
  type ContextDocument,
  type ContextReport,
  type ToolRequest,
} from './schema.js'
export * from './schema.js'

export type ToolAccess = 'read' | 'preview' | 'author'
type Entry = ReturnType<ContextScope['inspect']>
function inspect(entry: Entry, scope: ContextScope, book?: Messages) {
  const { scope: id, key, provider, value, path, reads, readers, possible, definition } = entry
  const { source, unit, type } = definition
  const node: NonNullable<ContextReport['node']> = {
    scope: id,
    key,
    provider,
    value,
    path,
    reads,
    readers,
    possible,
    type,
    ...(source && { source }),
    ...(unit && { unit }),
  }
  if (book && 'value' in definition && 'call' in definition.value) {
    const expr = definition.value
    const row = book.catalog.entries.find(
      (item) => expr.call === 'message.' + book.catalog.package + '.' + item.id,
    )
    if (row) {
      const lang = expr.args[0]
      const requested =
        'read' in lang ? scope.read(lang.read) : 'literal' in lang ? lang.literal : undefined
      node.message = {
        id: row.id,
        object: row.object,
        field: row.field,
        path: row.path,
        sourceRevision: row.source.revision,
        ...(row.file !== undefined && { file: row.file }),
        ...(typeof requested === 'string' && book.resolve(row.id, requested)),
      }
    }
  }
  return node
}

function link(doc: ContextDocument) {
  const book = doc.catalog ? openMessages(doc.catalog, doc.fallback) : undefined
  if (!book && doc.fallback) invalid('catalog', ['fallback'])
  const plan = compileContexts(doc.program, book?.operations)
  const keys = [...plan.ir.inputs, ...plan.ir.derived].map((spec) => spec.id)
  const display = doc.display ?? plan.ir.derived.map((spec) => spec.id)
  const names = new Set(keys)
  for (const [i, key] of display.entries())
    if (!names.has(key)) invalid('missing', ['display', i], { key })
  const live = plan.create({ scopes: doc.scopes })
  function views() {
    return doc.scopes
      .filter((s) => s.kind === 'preview' || s.kind === 'player')
      .map(({ id, kind }) => {
        const scope = live.scope(id)
        return {
          id,
          kind: kind!,
          values: Object.fromEntries(display.map((key) => [key, scope.read(key)])),
        }
      })
  }
  return { live, book, keys, views }
}

/** Edits always target a detached copy. Even an author cannot forward a
 * command to gameplay. Host capabilities are not part of a saved request. */
export function openContextTools(input: unknown, options: { access?: ToolAccess } = {}) {
  checkTree(input)
  const access = options.access ?? 'author'
  let doc = freeze(contextDocumentSchema.parse(input))
  let session = link(doc),
    disposed = false
  function check() {
    if (disposed) invalid('disposed', [], {}, 'runtime')
  }
  function run(request: ToolRequest): ContextReport {
    check()
    checkTree(request)
    const op = toolRequestSchema.parse(request)
    const { action } = op
    const { book, live, views, keys } = session
    const revision = doc.revision
    if ('base' in op) {
      if (access === 'read' || (action === 'import' && access !== 'author'))
        invalid('permission', ['action'], { action }, 'runtime')
      if (revision !== op.base)
        invalid('revision', ['base'], { expected: op.base, actual: revision }, 'runtime')
      if (revision >= Number.MAX_SAFE_INTEGER) invalid('revision', ['revision'])
    }
    if (action === 'list') return freeze({ revision, action, scopes: doc.scopes, keys })
    if (action === 'preview') return freeze({ revision, action, views: views() })
    if (action === 'inspect' || action === 'trace') {
      const scope = live.scope(op.scope)
      const node = inspect(scope.inspect(op.key), scope, book)
      if (action === 'inspect') return freeze({ revision, action, node })
      return freeze({
        revision,
        action,
        node,
        trace: scope.trace(op.key).map((item) => inspect(item, scope, book)),
      })
    }
    if (action === 'override' || action === 'inherit' || action === 'apply') {
      const scope = live.scope(op.scope)
      const target = doc.scopes.find((s) => s.id === op.scope)
      if (target?.kind !== 'preview') invalid('previewOnly', ['scope'], { id: op.scope }, 'runtime')
      const changes =
        action === 'apply'
          ? op.changes
          : [action === 'override' ? set(op.key, op.value) : inherit(op.key)]
      const draft = scope.preview(changes)
      for (const item of draft.result.scopes)
        if (doc.scopes.find((s) => s.id === item.id)?.kind !== 'preview')
          invalid('previewOnly', ['scope'], { id: item.id }, 'runtime')
      const result = draft.commit()
      const affected = result.scopes.map((row) => ({
        id: row.id,
        changed: [...row.changed],
        providers: [...row.providers],
        evaluated: [...row.evaluated],
      }))
      if (affected.length) {
        const next = live.snapshot().find((s) => s.id === op.scope)!
        doc = freeze({
          ...doc,
          revision: revision + 1,
          scopes: doc.scopes.map((s) => (s.id === op.scope ? { ...s, values: next.values } : s)),
        })
      }
      return freeze({
        revision: doc.revision,
        action,
        affected,
        views: views(),
        ...('key' in op && { node: inspect(scope.inspect(op.key), scope, book) }),
      })
    }
    if (!book) invalid('catalog', ['catalog'])
    if (action === 'validate')
      return freeze({ revision, action, coverage: book.coverage(op.locale ?? book.catalog.locale) })
    if (action === 'export')
      return freeze({ revision, action, sheet: exportTranslations(book.catalog, op.locale) })
    const catalog = importTranslations(book.catalog, op.sheet)
    const affected: NonNullable<ContextReport['affected']> = []
    if (catalog.revision !== book.catalog.revision) {
      const next = freeze({ ...doc, revision: revision + 1, catalog })
      const candidate = link(next)
      for (const { id } of doc.scopes) {
        const before = live.scope(id),
          after = candidate.live.scope(id)
        const changed = keys.filter((key) => !sameData(before.read(key), after.read(key)))
        if (changed.length)
          affected.push({
            id,
            changed,
            providers: [],
            evaluated: next.program.derived.map((spec) => spec.id),
          })
      }
      session = candidate
      doc = next
      live.dispose()
    }
    return freeze({
      revision: doc.revision,
      action,
      affected,
      views: session.views(),
      coverage: session.book!.coverage(op.sheet.locale),
    })
  }
  return Object.freeze({
    run,
    execute: (request: unknown) =>
      attempt(() => run(request as ToolRequest), 'validation', 'context.request'),
    document() {
      check()
      return doc
    },
    dispose() {
      if (disposed) return
      disposed = true
      session.live.dispose()
    },
  })
}
export type ContextTools = ReturnType<typeof openContextTools>
