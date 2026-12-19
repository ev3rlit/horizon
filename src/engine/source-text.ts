import { findNodeAtLocation, parseTree, visit, type Node, type ParseError } from 'jsonc-parser'
import { isNode, parseDocument, visit as walk } from 'yaml'
import type { SourcePath } from './result.js'

export type Span = [start: number, end: number]
type Format = 'json' | 'yaml'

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
  function range(path: SourcePath): Span | undefined {
    if (format === 'yaml') {
      const node = yaml?.getIn(path, true)
      if (isNode(node) && node.range) return [node.range[0], node.range[1]]
      return
    }
    if (!tree) {
      const problems: ParseError[] = []
      tree = parseTree(json, problems, { disallowComments: true })
      const first = problems[0]
      if (first) syntax ??= [bom + first.offset, bom + first.offset + first.length]
    }
    const node = tree && findNodeAtLocation(tree, path)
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
  return { read: format === 'json' ? readJSON : readYAML, range, invalid }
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
