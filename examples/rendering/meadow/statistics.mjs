export function describe(rows) {
  const pick = (list, p) => list.sort((a, b) => a - b)[Math.ceil(p * list.length) - 1] ?? null
  const round = (n) => (n === null ? null : +n.toFixed(3))
  const values = (k) => rows.flatMap((r) => (r[k] === null ? [] : [r[k]]))
  const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null)
  const cadence = values('ms'),
    gpu = values('gpu')
  const passes = {}
  for (const r of rows)
    for (const [id, value] of Object.entries(r.passes)) {
      passes[id] = (passes[id] ?? 0) + value
    }
  const largest = Object.entries(passes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, v]) => [name, round(v / gpu.length)])
  return {
    frames: rows.length,
    fps: round(1000 / avg(cadence)),
    p50: round(pick(cadence, 0.5)),
    p95: round(pick(cadence, 0.95)),
    p99: round(pick(cadence, 0.99)),
    over25: cadence.filter((n) => n > 25).length,
    cpuP95: round(pick(values('cpu'), 0.95)),
    gpuSamples: gpu.length,
    gpuP50: round(pick(gpu, 0.5)),
    gpuP95: round(pick(gpu, 0.95)),
    largest,
    candidates: [Math.min(...values('candidates')), Math.max(...values('candidates'))],
  }
}
