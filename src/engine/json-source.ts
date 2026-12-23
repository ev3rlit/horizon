import { visit } from 'jsonc-parser'

// JSON.parse validates syntax and supplies the actual values. Inspect the
// original tokens as well, before duplicate names disappear from the object.
// Keep the runtime's JSON entry point independent of the YAML reader.
export function readJSON(text: string, duplicate?: (span: [number, number]) => void): unknown {
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const json = text.slice(bom)
  const value: unknown = JSON.parse(json)
  const keys: Set<string>[] = []
  visit(json, {
    onObjectBegin() {
      keys.push(new Set())
    },
    onObjectProperty(key, offset, length, line, column) {
      const names = keys[keys.length - 1]
      if (names.has(key)) {
        duplicate?.([offset + bom, offset + bom + length])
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
