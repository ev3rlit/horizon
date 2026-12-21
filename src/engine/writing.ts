import { stringify } from 'yaml'
import { gameTable } from './composition/game-tree.js'
import { walkData } from './declarations.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from './result.js'

const defaultBytes = 4 * 1024 * 1024
const utf8 = new TextEncoder()
function invalid(code: string, path: SourcePath): never {
  throw new EngineFault(issue(code, { phase: 'validation', path }))
}

/** Expand a shared value once per occurrence. Walk only own data properties,
 * so neither getters nor a custom serialization hook can run during export. */
function jsonTree(root: unknown, pretty: boolean, maxBytes: number) {
  const parts: string[] = []
  let remaining = maxBytes
  function put(text: string, at: SourcePath) {
    // One UTF-16 unit takes at least one byte. Check the exact UTF-8 size
    // once at the boundary, without allocating a byte array for each key.
    remaining -= text.length
    if (remaining < 0) invalid('declaration.limit', at)
    parts.push(text)
  }
  function line(at: SourcePath) {
    if (pretty) put('\n' + '  '.repeat(at.length), at)
  }
  walkData(root, {
    table: gameTable,
    visitor: {
      scalar(value, at) {
        if (typeof value === 'string' && value.length > remaining) invalid('declaration.limit', at)
        put(Object.is(value, -0) ? '-0' : JSON.stringify(value), at)
      },
      open(array, at) {
        put(array ? '[' : '{', at)
      },
      entry(key, index, at) {
        if (index) put(',', at)
        line(at)
        if (typeof key === 'string') {
          if (key.length > remaining) invalid('declaration.limit', at)
          put(JSON.stringify(key), at)
          put(pretty ? ': ' : ':', at)
        }
      },
      close(array, count, at) {
        if (count) line(at)
        put(array ? ']' : '}', at)
      },
    },
  })
  put('\n', [])
  return parts.join('')
}

/** Produce portable source text for declarationReader and declarationSource.
 * Semantic validation is supplied by the host's chosen compiler. */
export function declarationWriter(
  format: 'json' | 'yaml',
  { maxBytes = defaultBytes }: { maxBytes?: number } = {},
) {
  return (value: unknown): Result<string> =>
    attempt(
      () => {
        if (format !== 'json' && format !== 'yaml') invalid('declaration.format', [])
        if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) invalid('declaration.limit', [])
        const json = jsonTree(value, format === 'json', maxBytes)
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
