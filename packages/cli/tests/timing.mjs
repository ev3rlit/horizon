export const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const median =
    (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
  const ms = (n) => Number(n.toFixed(6))
  return {
    count: sorted.length,
    medianMs: ms(median),
    p95Ms: ms(sorted[Math.ceil(sorted.length * 0.95) - 1]),
    minMs: ms(sorted[0]),
    maxMs: ms(sorted.at(-1)),
    samplesMs: values.map(ms),
  }
}
