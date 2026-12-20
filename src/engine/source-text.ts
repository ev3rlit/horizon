import {
  findNodeAtLocation,
  findNodeAtOffset,
  getNodePath,
  parseTree,
  visit,
  type Node,
  type ParseError,
} from 'jsonc-parser'
import { isNode, isMap, isSeq, isScalar, parseDocument, visit as walk } from 'yaml'
import type { SourcePath } from './result.js'

export type Span = [start: number, end: number]
type Format = 'json' | 'yaml'
type Token = { key: boolean; path: SourcePath; label: string }

// Keep the container path for a property and the full path for its value.
// Comments, punctuation and numeric literals cannot name a declaration.
function yamlToken(node: unknown, offset: number, path: SourcePath, key = false): Token | undefined {
  if (!isNode(node) || !node.range || offset < node.range[0] || offset >= node.range[1]) return
  if (isScalar(node) && typeof node.value === 'string') return { key, path, label: node.value }
  if (isSeq(node)) {
    for (const [i, item] of node.items.entries()) {
      const found = yamlToken(item, offset, [...path, i])
      if (found) return found
    }
  } else if (isMap(node)) {
    for (const pair of node.items) {
      const name = pair.key
      if (!isScalar(name) || typeof name.value !== 'string') continue
      const found =
        yamlToken(name, offset, path, true) ?? yamlToken(pair.value, offset, [...path, name.value])
      if (found) return found
    }
  }
}

/** Strict parsing stays in charge. The tolerant JSON tree is built only if
 * the author requests locations and never supplies a value to the compiler. */
export function sourceText(text: string, format: Format) {
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const json = text.slice(bom)
  let tree: Node | undefined, syntax: Span | undefined
  let yaml: ReturnType<typeof parseDocument> | undefined
  function readJSON() {
    const value: unknown = JSON.parse(json)
    const keys: Set<string>[] = []
    visit(json, {
      onObjectBegin() {
        keys.push(new Set())
      },
      onObjectProperty(key, offset, length, line, column) {
        const names = keys[keys.length - 1]
        if (names.has(key)) {
          syntax = [offset + bom, offset + bom + length]
          throw new SyntaxError('JSON ' + (line + 1) + '행 ' + (column + 1) + '열 · 중복 키 ' + key)
        }
        names.add(key)
      },
      onObjectEnd() {
        keys.pop()
      },
    })
    return value
  }
  function readYAML(): unknown {
    const doc = (yaml = parseDocument(text, { schema: 'core', uniqueKeys: true, stringKeys: true }))
    const problem = doc.errors[0] ?? doc.warnings[0]
    if (problem) {
      syntax = problem.pos
      // A duplicate key spans just its first character in the parser message.
      if (problem.code === 'DUPLICATE_KEY')
        walk(doc, {
          Scalar(key, node) {
            if (key === 'key' && node.range?.[0] === problem.pos[0]) {
              syntax = [node.range[0], node.range[1]]
              return walk.BREAK
            }
          },
        })
      throw problem
    }
    try {
      return doc.toJS({ maxAliasCount: 0 })
    } catch (error) {
      walk(doc, {
        Alias(_, node) {
          if (node.range) syntax = [node.range[0], node.range[1]]
          return walk.BREAK
        },
      })
      throw error
    }
  }
  function jsonTree() {
    if (!tree) {
      const problems: ParseError[] = []
      tree = parseTree(json, problems, { disallowComments: true })
      const first = problems[0]
      if (first) syntax ??= [bom + first.offset, bom + first.offset + first.length]
    }
    return tree
  }
  function token(offset: number): Token | undefined {
    if (format === 'yaml') return yamlToken(yaml?.contents, offset, [])
    const root = jsonTree()
    const node = root && findNodeAtOffset(root, offset - bom)
    if (!node || node.type !== 'string') return
    const key = node.parent?.type === 'property' && node.parent.children?.[0] === node
    const path = getNodePath(node)
    return { key, path: key ? path.slice(0, -1) : path, label: node.value }
  }
  function range(path: SourcePath, key = false): Span | undefined {
    if (format === 'yaml') {
      const parent = key && yaml?.getIn(path.slice(0, -1), true)
      const node =
        key && isMap(parent)
          ? parent.items.find((pair) => isScalar(pair.key) && pair.key.value === path.at(-1))?.key
          : yaml?.getIn(path, true)
      if (isNode(node) && node.range) return [node.range[0], node.range[1]]
      return
    }
    const root = jsonTree()
    const value = root && findNodeAtLocation(root, path)
    const node = key && value?.parent?.type === 'property' ? value.parent.children?.[0] : value
    if (node) return [node.offset + bom, node.offset + bom + node.length]
  }
  function invalid(): Span {
    if (!syntax && format === 'json') {
      try {
        range([])
      } catch {
        /* A recursion limit can stop both parsers. */
      }
    }
    return syntax ?? [0, 0]
  }
  return { read: format === 'json' ? readJSON : readYAML, range, invalid, token }
}

/** Line and column are one based, offsets and columns use UTF-16 code units
 * so both browser selections and String.slice can use them unchanged. */
export function lineIndex(text: string) {
  const lines = [0]
  for (const newline of text.matchAll(/\r\n?|\n/g)) lines.push(newline.index + newline[0].length)
  return (value: number) => {
    const offset = Math.max(0, Math.min(value, text.length))
    let low = 0,
      high = lines.length
    while (low + 1 < high) {
      const middle = (low + high) >>> 1
      if (lines[middle] <= offset) low = middle
      else high = middle
    }
    return { offset, line: low + 1, column: offset - lines[low] + 1 }
  }
}
