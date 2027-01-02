export function summarize({ wall, done }) {
  const elapsed = wall.at(-1) - wall[0]
  const gaps = wall
    .slice(1)
    .map((t, i) => t - wall[i])
    .sort((a, b) => a - b)
  const q = (x) => +gaps[Math.ceil(x * gaps.length) - 1].toFixed(3)
  let peak = 0,
    begin = 0
  for (let i = 1; i < wall.length; i++) {
    while (wall[i] - wall[begin] >= 1000) begin++
    if (wall[i] - wall[0] >= 1000) peak = Math.max(peak, i - begin + 1)
  }
  const round = (x) => +x.toFixed(2)
  return {
    frames: gaps.length,
    elapsedMs: round(elapsed),
    fps: round((gaps.length * 1000) / (done - wall[0])),
    loopHz: round((gaps.length * 1000) / elapsed),
    peak1s: peak,
    p50ms: q(0.5),
    p95ms: q(0.95),
    p99ms: q(0.99),
    maxMs: q(1),
    drainMs: round(done - wall.at(-1)),
  }
}
