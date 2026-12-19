import { visit } from 'jsonc-parser'
import { parseDocument } from 'yaml'

/** Match YAML's duplicate-key semantics. JSON.parse alone silently uses
 * the last definition, including when the keys differ only in escaping. */
function json(text: string): unknown {
  const source = text.replace(/^\uFEFF/, '')
  const document: unknown = JSON.parse(source)
  const keys: Set<string>[] = []
  visit(source, {
    onObjectBegin: () => {
      keys.push(new Set())
    },
    onObjectProperty(key, _offset, _length, line, column) {
      const names = keys[keys.length - 1]
      if (names.has(key)) throw new SyntaxError(`JSON ${line + 1}행 ${column + 1}열 · 중복 키 ${key}`)
      names.add(key)
    },
    onObjectEnd: () => {
      keys.pop()
    },
  })
  return document
}

function yaml(text: string): unknown {
  const document = parseDocument(text, { schema: 'core', uniqueKeys: true, stringKeys: true })
  if (document.errors.length || document.warnings.length)
    throw document.errors[0] ?? document.warnings[0]
  return document.toJS({ maxAliasCount: 0 })
}

/** Compose a trusted interpreter with either text syntax. Importing the
 * player or simulation does not bring the YAML parser into the runtime. */
export function declarationReader<T>(interpret: (document: unknown) => T) {
  return Object.freeze({
    json: (text: string) => interpret(json(text)),
    yaml: (text: string) => interpret(yaml(text)),
  })
}
