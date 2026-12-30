export const now = () => performance.now()
export const us = (ms) => Math.round(ms * 1e6) / 1e3
export function check(test, label) {
  if (!test) throw Error(typeof label === 'function' ? label() : label)
}
export function take(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
export function equal(a, b, path = '') {
  if (typeof a === 'number' || typeof b === 'number')
    return check(
      Number.isFinite(a) && Object.is(a, b),
      () => path + ' expected ' + String(a) + ' actual ' + String(b),
    )
  if (a === b) return
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    throw Error(path + ' ' + String(a) + ' vs ' + String(b))
  const keys = Object.keys(a)
  check(
    keys.length === Object.keys(b).length,
    () => path + ' length ' + keys.length + ' vs ' + Object.keys(b).length,
  )
  for (const name of keys) {
    check(Object.hasOwn(b, name), () => path + ' missing ' + name)
    equal(a[name], b[name], path + '/' + name)
  }
}
// This is only a compact record. No digest is used in place of an equality check.
export async function digest(v) {
  const text = JSON.stringify(v, (_, x) =>
    typeof x === 'number' && Object.is(x, -0) ? { $minusZero: true } : x,
  )
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
}
export function memory() {
  if (WEB) return performance.memory?.usedJSHeapSize ?? null
  return process.memoryUsage().rss
}
export function resolution() {
  let tick = Infinity,
    previous = now()
  for (let i = 0; i < 4096; i++) {
    const stamp = now()
    if (stamp > previous) tick = Math.min(tick, stamp - previous)
    previous = stamp
  }
  return Number.isFinite(tick) ? us(tick) : null
}
export async function pair(cfg, order, arm) {
  const runs = {}
  let oracle
  for (const side of order) {
    globalThis.gc?.()
    const before = memory()
    const { final, data } = await arm(side)
    if (!oracle) oracle = final
    else equal(oracle, final, cfg.id)
    runs[side] = { ...data, hash: await digest(final), before, after: memory() }
  }
  return { order, ...runs }
}
