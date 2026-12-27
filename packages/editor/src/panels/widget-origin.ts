/** Navigate only the active compile plan and the host's authorized source snapshots. */
import {
  ui,
  type Compiled,
  type Definition,
  type Origin,
  type Part,
  type ViewNode,
} from 'everlight-engine/ui'
import { sameData } from '../../../engine/src/declarations'
import { sourceText, type Span } from '../../../engine/src/source-text'
type Path = Origin['path']
type SourceLocation = { path: Path; span: Span }
export type WidgetOriginFile = {
  file: string
  text: string
  revision: number
  pkg?: string
} & (
  | { format: 'json' | 'yaml' }
  | {
      format: 'ts' | 'tsx'
      /** Host-generated declaration and opt-in literal locations. No source code is executed. */
      declaration: Definition
      literals: readonly SourceLocation[]
    }
)
function at(root: unknown, path: Path) {
  let v = root
  for (const key of path) {
    if (!v || typeof v !== 'object' || !Object.hasOwn(v, key)) return
    v = (v as Record<string, unknown>)[key]
  }
  return v
}
const bytes = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
function literal(text: string, span: Span, expected: unknown) {
  const [start, end] = span
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start)
    return false
  const buffer = bytes.encode(text)
  if (end > buffer.length || !['string', 'number', 'boolean'].includes(typeof expected)) return false
  try {
    const value = decoder.decode(buffer.subarray(start, end))
    if (text.indexOf(value) !== text.lastIndexOf(value)) return false
    if (/^'[^'\\\r\n]*'$/.test(value)) return value.slice(1, -1) === expected
    return JSON.parse(value) === expected
  } catch {
    return false
  }
}
function locate(file: WidgetOriginFile, path: Path, expected: unknown) {
  if (file.format === 'json' || file.format === 'yaml') {
    const reader = sourceText(file.text, file.format)
    reader.read()
    const found = reader.range(path)
    if (!found) return
    return found.map((i) => bytes.encode(file.text.slice(0, i)).length) as Span
  }
  if (!('literals' in file)) return
  const matches = file.literals.filter((v) => sameData(v.path, path))
  if (matches.length !== 1) return
  const { span } = matches[0]
  if (file.literals.some((m) => m !== matches[0] && m.span[0] < span[1] && m.span[1] > span[0])) return
  if (literal(file.text, span, expected)) return span
}

/** Select by full runtime key, placement and document identity. A suggestion is never a write grant. */
export function traceWidgetOrigin(
  plan: Compiled,
  selection: {
    node: Pick<ViewNode, 'key' | 'source'>
    placement?: string
    revision: number
    field?: Path
  },
  files: readonly WidgetOriginFile[],
) {
  const { node, placement, field = [], revision } = selection
  const [root, ...keys] = node.key.split('/')
  const use = placement ? [placement, ...keys] : keys
  const chain = plan.origins.filter(
    (o) => o.use.length <= use.length && o.use.every((k, i) => k === use[i]),
  )
  const rejected = {
    readOnly: true as const,
    chain: [] as Origin[],
    fields: [],
    actions: [],
    target: undefined,
    path: undefined,
    value: undefined,
  }
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    root !== plan.root.id ||
    node.source.part !== use.at(-1)
  )
    return rejected
  let doc = plan.root
  let pkg: string | undefined
  const fields: Array<{ origin: Origin; path: Path; value: unknown }> = []
  const actions: typeof fields = []
  const route: Origin[] = []
  // A placement prefixes the use path but does not introduce a widget node.
  for (let n = placement ? 2 : 1; n <= use.length; n++) {
    const candidates = chain.filter(
      (o) =>
        o.use.length === n &&
        o.document.id === doc.id &&
        o.document.version === doc.version &&
        o.path[0] !== 'changes' &&
        o.path[0] !== 'base',
    )
    const origin = candidates[0]
    if (!origin || candidates.some((o) => !sameData(o, origin))) return rejected
    const part = at(doc, origin.path) as Part | undefined
    if (part?.key !== use[n - 1]) return rejected
    route.push(origin)
    for (const [key, value] of Object.entries(part.inputs ?? {}))
      fields.push({ origin, path: [...origin.path, 'inputs', key], value })
    for (const [key, value] of Object.entries(part.outputs ?? {}))
      actions.push({ origin, path: [...origin.path, 'outputs', key], value })
    if (n < use.length && part.resolved) {
      doc = part.resolved
      pkg = part.ref?.pkg
    }
  }
  const selected = route.at(-1)
  if (!selected || doc.id !== node.source.id || doc.version !== node.source.version) return rejected
  const path = [...selected.path, ...field]
  const value = at(doc, path)
  const found: Array<{ file: string; span: Span; format: WidgetOriginFile['format'] }> = []
  for (const file of files) {
    if (file.revision !== revision || file.pkg !== pkg) continue
    const parsed =
      'declaration' in file ? ui.normalize(file.declaration) : ui.read(file.text, file.format)
    if (!parsed.ok) continue
    const source = parsed.value
    if (source.id !== doc.id || source.version !== doc.version || source.kind !== doc.kind) continue
    if (
      at(source, [...selected.path, 'key']) !== node.source.part ||
      value === undefined ||
      !sameData(at(source, path), value)
    )
      continue
    if (selected.span && !('declaration' in file)) {
      const range = locate(file, selected.path, undefined)
      if (!sameData(selected.span, range)) continue
    }
    const span = locate(file, path, value)
    if (span) found.push({ file: file.file, span, format: file.format })
  }
  const target = found.length === 1 ? found[0] : undefined
  return { chain: route, fields, actions, path, value, target, readOnly: !target }
}
