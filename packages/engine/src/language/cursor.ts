import { getLocation, getNodeValue, parseTree } from 'jsonc-parser'
import { parseDocument } from 'yaml'
import { checkGameTree } from '../composition/game-tree.js'
import type { DeclarationText } from '../review.js'
import type { SourcePath } from '../result.js'

type Target = { path: SourcePath; key: boolean }
export type Cursor = Target & {
  root: unknown
  marker: string
  prefix: string
  start: number
  end: number
  colon: boolean
}

function find(value: unknown, marker: string, path: SourcePath = []): Target | undefined {
  if (value === marker) return { path, key: false }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (key === marker) return { path, key: true }
    const target = find(child, marker, [...path, Array.isArray(value) ? Number(key) : key])
    if (target) return target
  }
}

// A temporary placeholder gives even incomplete documents a path. Never
// send the repaired buffer to a validator, compiler or runtime.
export function cursor({ text, format }: DeclarationText, offset: number): Cursor | undefined {
  let start = offset,
    end = offset
  while (start && /[\w.-]/.test(text[start - 1])) start--
  while (end < text.length && /[\w.-]/.test(text[end])) end++
  const prefix = text.slice(start, offset)
  const quote = text[start - 1]
  if (quote === '"' || (format === 'yaml' && quote === "'")) {
    start--
    if (text[end] === quote) end++
  }
  const colon = /^[ \t]*:/.test(text.slice(end))
  const marker = '__everlight_cursor_' + offset + '__'
  if (text.includes(marker)) return
  const before = text.slice(0, start),
    after = text.slice(end)
  let root: unknown, target: Target | undefined
  if (format === 'json') {
    const temporary = before + JSON.stringify(marker) + after
    const at = getLocation(temporary, start + 1)
    const tree = parseTree(temporary, [], { disallowComments: true })
    if (!tree || at.previousNode?.value !== marker) return
    const key = at.isAtPropertyKey
    root = getNodeValue(tree)
    target = { path: key ? at.path.slice(0, -1) : at.path, key }
  } else {
    const line = before.slice(Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1)
    const likelyKey = !colon && (!line.trim() || /[{,]\s*$/.test(line) || /^\s*-\s+$/.test(line))
    const temporary = before + marker + (likelyKey ? ': null' : '') + after
    const doc = parseDocument(temporary, { schema: 'core', stringKeys: true, uniqueKeys: true })
    root = doc.toJS({ maxAliasCount: 0 })
    checkGameTree(root)
    target = find(root, marker)
  }
  if (!target) return
  return { ...target, root, marker, prefix, start, end, colon }
}
