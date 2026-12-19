// Plain JSON.stringify loses the sign of zero, e.g. in a contact normal.
// Only this constant numeric token can bypass escaping, never user-provided text.
const negativeZero = 'rawJSON' in JSON && typeof JSON.rawJSON === 'function' ? JSON.rawJSON('-0') : 0

export function serializeJSON(value: unknown, indent?: number) {
  return JSON.stringify(
    value,
    (_key, item: unknown) => (Object.is(item, -0) ? negativeZero : item),
    indent,
  )
}
