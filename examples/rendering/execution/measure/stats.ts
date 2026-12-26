export type Samples = Record<string, number[]>
export function record(samples: Samples, name: string, value: number) {
  if (!Number.isFinite(value) || value < 0) throw Error('Invalid sample ' + name)
  ;(samples[name] ??= []).push(value)
}

// Nearest rank. No trimming, no pooling the first frame with later draws.
export function distribution(xs: number[]) {
  if (!xs.length) return null
  const sorted = xs.toSorted((a, b) => a - b)
  const rank = (p: number) => sorted[Math.ceil(p * sorted.length) - 1]
  return { n: xs.length, p50: rank(0.5), p95: rank(0.95), p99: rank(0.99) }
}
export function describe(samples: Samples) {
  return Object.fromEntries(Object.entries(samples).map(([name, xs]) => [name, distribution(xs)]))
}
