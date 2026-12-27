/** Budget and admission rules shared by measurement and independent offline verification. */
export const variants = ['baseline', 'candidate1', 'candidate2'] as const
export type Variant = (typeof variants)[number]
export function quantile(samples: readonly number[], size: number, rank: number) {
  if (
    samples.length !== size ||
    samples.some((v) => !Number.isFinite(v) || v < 0) ||
    !Number.isInteger(rank) ||
    rank < 1 ||
    rank > size
  )
    throw Error('measurement.missing')
  return [...samples].sort((a, b) => a - b)[rank - 1]
}
export const median = (s: readonly number[]) => quantile(s, 3, 2)
export function cpuSummary(rounds: readonly (readonly number[])[]) {
  if (rounds.length !== 3 || rounds.some((r) => r.length !== 3)) throw Error('measurement.incomplete')
  const columns = [0, 1, 2].map((i) => rounds.map((r) => r[i]))
  const sums = rounds.map((r) => r.reduce((a, b) => a + b, 0))
  return {
    rounds,
    medians: columns.map(median),
    maxima: columns.map((c) => quantile(c, 3, 3)),
    sums,
    medianSum: median(sums),
  }
}
export function cpuDecision(base: ReturnType<typeof cpuSummary>, next: ReturnType<typeof cpuSummary>) {
  const within = next.medians.map((v, i) => v <= base.maxima[i])
  return {
    within,
    reduction: 1 - next.medianSum / base.medianSum,
    pass: within.every(Boolean) && next.medianSum <= 0.9 * base.medianSum,
  }
}
export function gpuDecision(
  base: { ms: number; bytes: number }[],
  next: { ms: number; bytes: number }[],
) {
  const ms = median(next.map((v) => v.ms)),
    limit = quantile(
      base.map((v) => v.ms),
      3,
      3,
    )
  const bytes = median(next.map((v) => v.bytes)),
    cpuBytes = median(base.map((v) => v.bytes))
  return { ms, limit, bytes, cpuBytes, pass: ms <= limit && bytes < cpuBytes }
}
