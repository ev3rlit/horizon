import { checkTree, freeze, sameData } from '../declarations.js'
import type { DerivedContext, Expression } from '../context/schema.js'
import type { Messages } from '../localization/index.js'
import { message, messageRefSchema, messageSchema, problem } from '../localization/message.js'
import { readUI } from './schema.js'

export type MessageBinding = { key: string; args?: Record<string, Expression> }
/** Lower an authoring tree into the existing UI schema and context expressions.
 * The same explicit message reference can name both a button and its caption. */
export function localizeUI(
  source: unknown[],
  book: Messages,
  locale: Expression,
  bindings: Readonly<Record<string, MessageBinding>> = {},
) {
  checkTree(source)
  checkTree(bindings)
  const text: Record<string, string> = {},
    labels: Record<string, string> = {}
  const derived = new Map<string, DerivedContext>()
  const used = new Set<string>()
  const byId = new Map(book.catalog.entries.map((entry) => [entry.id, entry]))
  function widget(input: unknown): unknown {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return input
    const node = { ...input } as Record<string, unknown>
    if (Array.isArray(node.children)) node.children = node.children.map(widget)
    const field =
      node.kind === 'text'
        ? 'value'
        : node.kind === 'progress' || node.kind === 'button'
          ? 'label'
          : null
    if (!field) return node
    const raw = node[field]
    if (
      raw &&
      typeof raw === 'object' &&
      'kind' in raw &&
      (raw.kind === 'frame' || raw.kind === 'state')
    )
      return node
    const id = node.id
    if (typeof id !== 'string') problem('identity', [field])
    const ref = messageRefSchema.safeParse(raw)
    const owner = ref.success ? ref.data.object : id,
      slot = ref.success ? ref.data.field : field
    const target = owner + '.' + slot
    const entry = byId.get(book.id(owner, slot))!
    if (!ref.success) {
      const value = typeof raw === 'string' ? message(raw) : messageSchema.parse(raw)
      if (!sameData(value.text, entry.source.text) || !sameData(value.args, entry.source.args))
        problem('revision', [owner, slot])
    }
    const binding = Object.hasOwn(bindings, target) ? bindings[target] : undefined
    const key = binding?.key ?? 'ui.message.' + entry.id
    if (!used.has(target)) {
      if (derived.has(key)) problem('duplicate', [target, key])
      used.add(target)
      derived.set(key, {
        id: key,
        type: 'string',
        value: book.bind(owner, slot, locale, binding?.args),
        source: [entry.file ?? book.catalog.package, ...entry.path].join('/'),
      })
    }
    if (field === 'label') labels[id] = key
    else text[id] = key
    const original = entry.source.text
    node[field] = typeof original === 'string' ? original : original.forms.other
    return node
  }
  const tree = readUI(source.map(widget))
  for (const target of Object.keys(bindings)) if (!used.has(target)) problem('reference', [target])
  return freeze({ tree, text, labels, derived: [...derived.values()] })
}
