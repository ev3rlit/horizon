import { equal, check, digest } from '../common.mjs'

export async function compare(order, A, B) {
  const expected = A.reference()
  const runs = {},
    modules = { A, B }
  for (const side of order) {
    globalThis.gc?.()
    runs[side] = await modules[side].arm(expected)
  }
  equal(runs.A.final, runs.B.final, 'history, frames, observation')
  const a = runs.A.saved,
    b = runs.B.saved
  equal(1, a.version)
  equal(a.version, b.version)
  equal(a.data.length, b.data.length)
  check(
    a.data.every((v, i) => v === b.data[i]),
    'different checkpoint bytes',
  )
  const sha = await crypto.subtle.digest('SHA-256', a.data)
  const image = Array.from(new Uint8Array(sha), (x) => x.toString(16).padStart(2, '0')).join('')
  const result = { order, image }
  let reference
  for (const side of order) {
    globalThis.gc?.()
    const { continued, ...resume } = await modules[side].resume(side === 'A' ? b : a, expected)
    if (reference) equal(reference, continued, 'next step')
    reference = continued
    result[side] = { ...runs[side].record, resume }
  }
  result.continued = await digest(reference)
  return result
}
