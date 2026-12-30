// P0 and the batch host construct some equivalent objects in different key
// orders. Preserve strict numeric and array equality, order object keys only
// in the untimed copy used for the receipt.
export function canonical(v) {
  if (!v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(canonical)
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, canonical(v[k])]),
  )
}
