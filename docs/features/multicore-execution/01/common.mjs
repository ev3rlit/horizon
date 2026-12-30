export function check(condition, reason) {
  if (!condition) throw Error(reason)
}
export const now = () => performance.now()
export const us = (ms) => Math.round(ms * 1000)
export const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export const cut = (xs, p = 0.5) => xs.toSorted((a, b) => a - b)[Math.ceil(xs.length * p) - 1]
export function stats(xs) {
  return { p50: cut(xs), p95: cut(xs, 0.95), p99: cut(xs, 0.99), sum: xs.reduce((a, b) => a + b, 0) }
}
export const pairOrder = (i) => (i % 2 ? ['b', 'a'] : ['a', 'b'])
export function compare(rows, throughput = false) {
  const ratios = rows.map(({ a, b }) =>
    throughput ? a.stats.sum / b.stats.sum : b.stats.p95 / a.stats.p95,
  )
  return { ratio: cut(ratios), ratios, rows }
}
export function equal(a, b, tag) {
  if (Object.is(a, b)) return
  check(
    a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b),
    tag + ' value',
  )
  const keys = Object.keys(a)
  check(keys.length === Object.keys(b).length, tag + ' keys')
  for (const k of keys) {
    check(Object.hasOwn(b, k), tag + ' absent ' + k)
    if (!Object.is(a[k], b[k])) equal(a[k], b[k], tag + '.' + k)
  }
}
