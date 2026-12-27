/** UTF-8 has the same lexicographic order as Unicode scalar values. Comparing
 * UTF-16 code units would put supplementary characters before U+E000. */
export function compareKeys(left: string, right: string): number {
  if (left === right) return 0
  const a = left[Symbol.iterator]()
  const b = right[Symbol.iterator]()
  for (;;) {
    const x = a.next()
    const y = b.next()
    if (x.done || y.done) return x.done ? -1 : 1
    if (x.value !== y.value) return x.value.codePointAt(0)! - y.value.codePointAt(0)!
  }
}

/** H's preimage. Write keys ourselves because JSON.stringify reorders integer keys. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => compareKeys(a, b))
    return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}'
  }
  return JSON.stringify(value)
}
