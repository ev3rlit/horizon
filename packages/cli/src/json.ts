import { declarationWriter } from './core-command.js'
import { unwrap } from './protocol.js'

// Plain JSON.stringify loses the sign of zero, e.g. in a contact normal.
// Only this constant numeric token can bypass escaping, never user-provided text.
const negativeZero = 'rawJSON' in JSON && typeof JSON.rawJSON === 'function' ? JSON.rawJSON('-0') : 0

export function serializeJSON(value: unknown) {
  return JSON.stringify(value, (_key, item: unknown) => (Object.is(item, -0) ? negativeZero : item))
}

// Only the engine's detached JSON data is compacted. Shared subtrees are
// expanded by the writer and JS serialization hooks never see the original.
const writeJSON = declarationWriter('json')
export function declarationJSON(value: unknown) {
  return serializeJSON(JSON.parse(unwrap(writeJSON(value))))
}
