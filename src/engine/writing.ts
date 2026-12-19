import { stringify } from 'yaml'
import { attempt, EngineFault, issue, type Result, type SourcePath } from './result.js'

const maxBytes = 4 * 1024 * 1024
const utf8 = new TextEncoder()
function invalid(code: string, path: SourcePath): never {
  throw new EngineFault(issue(code, { phase: 'validation', path }))
}

/** Expand a shared value once per occurrence. Walk only own data properties,
 * so neither getters nor a custom serialization hook can run during export. */
function jsonTree(root: unknown, pretty: boolean) {
  const path: SourcePath = []
  const ancestors = new Set<object>()
  const parts: string[] = []
  let nodes = 250000,
    remaining = maxBytes
  function put(text: string) {
    // One UTF-16 unit takes at least one byte. Check the exact UTF-8 size
    // once at the boundary, without allocating a byte array for each key.
    remaining -= text.length
    if (remaining < 0) invalid('declaration.limit', path)
    parts.push(text)
  }
  function line() {
    if (pretty) put('\n' + '  '.repeat(path.length))
  }
  function visit(value: unknown) {
    if (--nodes < 0 || path.length > 64) invalid('declaration.limit', path)
    if (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'string' ||
      Number.isFinite(value)
    ) {
      if (typeof value === 'string' && value.length > remaining) invalid('declaration.limit', path)
      put(Object.is(value, -0) ? '-0' : JSON.stringify(value))
      return
    }
    if (typeof value !== 'object') invalid('declaration.value', path)
    if (ancestors.has(value)) invalid('declaration.cycle', path)
    ancestors.add(value)
    const array = Array.isArray(value)
    if (!array && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      invalid('declaration.value', path)
    if (array && value.length > nodes) invalid('declaration.limit', path)
    put(array ? '[' : '{')
    let count = 0
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === 'length') continue
      if (typeof key !== 'string') invalid('declaration.value', path)
      if (array && key !== String(count))
        invalid('declaration.value', [...path, count < value.length ? count : key])
      path.push(array ? count : key)
      const property = Object.getOwnPropertyDescriptor(value, key)
      if (!property?.enumerable || !('value' in property) || key === '__proto__')
        invalid('declaration.value', path)
      if (count++) put(',')
      line()
      if (!array) {
        if (key.length > remaining) invalid('declaration.limit', path)
        put(JSON.stringify(key))
        put(pretty ? ': ' : ':')
      }
      visit(property.value)
      path.pop()
    }
    if (array && count !== value.length) invalid('declaration.value', [...path, count])
    if (count) line()
    put(array ? ']' : '}')
    ancestors.delete(value)
  }
  visit(root)
  put('\n')
  return parts.join('')
}

/** Produce portable source text for declarationReader and declarationSource.
 * Semantic validation is supplied by the host's chosen compiler. */
export function declarationWriter(format: 'json' | 'yaml') {
  return (value: unknown): Result<string> =>
    attempt(
      () => {
        if (format !== 'json' && format !== 'yaml') invalid('declaration.format', [])
        const json = jsonTree(value, format === 'json')
        const text =
          format === 'json'
            ? json
            : stringify(JSON.parse(json), {
                aliasDuplicateObjects: false,
                defaultStringType: 'QUOTE_DOUBLE',
                lineWidth: 0,
                blockQuote: false,
                doubleQuotedAsJSON: true,
              })
        if (text.length > maxBytes || utf8.encode(text).length > maxBytes)
          invalid('declaration.limit', [])
        return text
      },
      'validation',
      'declaration.write',
    )
}
