import {
  createConnection,
  ErrorCodes,
  ResponseError,
  CompletionItemKind,
  DiagnosticSeverity,
  PositionEncodingKind,
  TextDocumentSyncKind,
  type Diagnostic,
  type CompletionList,
} from 'vscode-languageserver/node'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { diagnosticPage } from '../packages/engine/src/authoring'
import { languageTools } from '../packages/engine/src/language'
import { standardSchemas } from '../packages/engine/src/schemas'
import { openCatalogs } from '../packages/engine/src/game-data'
import type { DeclarationText } from '../packages/engine/src/review'
import { gamePlugins } from '../works/plugins'
import { gameFeatures } from '../works/library'
import catalog from '../works/data/catalog.json' with { type: 'json' }

// Use only the supplied document buffers. A URI identifies a buffer, never a
// request for filesystem or network access. Only the CLI's bundled catalog
// and trusted feature registrations participate in compilation.
const connection = createConnection(process.stdin, process.stdout)
const sources = { registry: gamePlugins, data: openCatalogs(catalog, 1) }
let tools = languageTools({ features: gameFeatures, ...sources })
const documents = new Map<string, TextDocument>()
const limit = 4 * 1024 * 1024
let related = false
connection.onInitialize(({ capabilities, initializationOptions }) => {
  const declarations: unknown = initializationOptions?.schemas
  const catalog = declarations === undefined ? undefined : standardSchemas.link(declarations)
  if (catalog && !catalog.ok)
    return new ResponseError(ErrorCodes.InvalidParams, catalog.error.code, {
      retry: false,
      issue: catalog.error,
    })
  const defaults = { ...sources, schemas: catalog?.value }
  const selection: unknown = initializationOptions?.plugins
  if (selection !== undefined) {
    const linked = gamePlugins.resolve(selection)
    if (!linked.ok)
      return new ResponseError(ErrorCodes.InvalidParams, linked.error.code, {
        retry: false,
        issue: linked.error,
      })
    tools = languageTools({ features: linked.value.features, ...defaults })
  } else tools = languageTools({ features: gameFeatures, ...defaults })
  related = capabilities.textDocument?.publishDiagnostics?.relatedInformation === true
  return {
    capabilities: {
      positionEncoding: PositionEncodingKind.UTF16,
      textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Incremental },
      completionProvider: { triggerCharacters: ['"', "'", ':', '{', ',', ' '] },
      definitionProvider: true,
    },
    serverInfo: { name: 'Everlight' },
  }
})
function read(doc: TextDocument): DeclarationText {
  const format = /ya?ml/i.test(doc.languageId) || /\.ya?ml$/i.test(doc.uri) ? 'yaml' : 'json'
  return { name: doc.uri, format, text: doc.getText() }
}
function publish(doc: TextDocument) {
  const input = read(doc)
  const diagnostics: Diagnostic[] = []
  if (Buffer.byteLength(input.text) > limit) {
    const start = doc.positionAt(0)
    diagnostics.push({
      range: { start, end: start },
      severity: DiagnosticSeverity.Error,
      code: 'language.limit',
      source: 'Everlight',
      message: '문서 크기는 4 MiB 이하여야 합니다.',
    })
  } else {
    const { entries, omitted, total } = diagnosticPage(tools.diagnostics(input))
    for (const problem of entries) {
      const truncated = omitted > 0 && diagnostics.length === 0
      const { start, end, code, message, path, source, phase, kind, match, origin, branch, parent } =
        problem
      const range = { start: doc.positionAt(start.offset), end: doc.positionAt(end.offset) }
      const item: Diagnostic = {
        range,
        severity: DiagnosticSeverity.Error,
        source: 'Everlight',
        code,
        message: truncated
          ? (message ?? code) + ' (전체 ' + total + '건 중 ' + omitted + '건 생략)'
          : (message ?? code),
        data: {
          phase,
          kind,
          path,
          source,
          match,
          origin,
          branch,
          parent,
          ...(problem.details && { details: problem.details }),
          ...(problem.reference && { reference: problem.reference }),
          ...(problem.referenceIncomplete && { referenceIncomplete: true }),
          ...(problem.projectionError && { projectionError: problem.projectionError }),
          ...(truncated && { omitted, total }),
        },
      }
      if (related && parent !== undefined && diagnostics[parent]) {
        const owner = diagnostics[parent]
        ;(owner.relatedInformation ??= []).push({
          location: { uri: doc.uri, range },
          message: message ?? code,
        })
      }
      diagnostics.push(item)
    }
  }
  return connection.sendDiagnostics({ uri: doc.uri, version: doc.version, diagnostics })
}
connection.onDidOpenTextDocument(({ textDocument: { uri, languageId, version, text } }) => {
  const doc = TextDocument.create(uri, languageId, version, text)
  documents.set(uri, doc)
  return publish(doc)
})
connection.onDidChangeTextDocument(({ textDocument: { uri, version }, contentChanges }) => {
  const previous = documents.get(uri)
  if (!previous || version <= previous.version || !contentChanges.length) return
  const updated = TextDocument.update(previous, contentChanges, version)
  documents.set(uri, updated)
  return publish(updated)
})
connection.onDidCloseTextDocument(({ textDocument: { uri } }) => {
  const previous = documents.get(uri)
  documents.delete(uri)
  return connection.sendDiagnostics({ uri, version: previous?.version, diagnostics: [] })
})
connection.onCompletion(({ textDocument: { uri }, position }, token): CompletionList => {
  const doc = documents.get(uri)
  const empty = { isIncomplete: false, items: [] }
  if (!doc || token.isCancellationRequested) return empty
  const input = read(doc)
  if (Buffer.byteLength(input.text) > limit) return empty
  const result = tools.complete(input, doc.offsetAt(position))
  if (!result.ok) return empty
  return {
    isIncomplete: true,
    items: result.value.map((item) => ({
      label: item.label,
      detail: item.detail,
      documentation: item.description,
      kind:
        item.kind === 'property'
          ? CompletionItemKind.Property
          : item.kind === 'feature'
            ? CompletionItemKind.Function
            : CompletionItemKind.EnumMember,
      sortText: (item.required ? '0' : '1') + item.label,
      textEdit: {
        range: { start: doc.positionAt(item.start), end: doc.positionAt(item.end) },
        newText: item.text,
      },
    })),
  }
})
connection.onDefinition(({ textDocument: { uri }, position }, token) => {
  const doc = documents.get(uri)
  if (!doc || token.isCancellationRequested) return null
  const input = read(doc)
  if (Buffer.byteLength(input.text) > limit) return null
  const result = tools.definitions(input, doc.offsetAt(position))
  if (!result.ok || !result.value.length) return null
  return result.value.map(({ start, end }) => ({
    uri,
    range: { start: doc.positionAt(start), end: doc.positionAt(end) },
  }))
})
connection.onShutdown(() => {
  documents.clear()
})
connection.listen()
