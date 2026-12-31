/** Runs inside the page. Keep accepted receipts alive until their own GPU
 * replies have arrived. Measurements and screenshots use separate runs. */
export async function replay({ intervals, warmup, path = 3 }) {
  const { level, flight, guided } = window.copperbend
  const times = [],
    frames = []
  const dt = 15 / intervals
  const route = Array.from({ length: intervals + 1 }, (_, k) =>
    path === 3 ? flight(dt * k) : guided(path, dt * k),
  )
  const next = () => new Promise((resolve) => requestAnimationFrame(resolve))
  let cold
  for (let k = -warmup - 1; k <= intervals; k++) {
    const n = k < 0 ? 0 : k,
      time = n * dt
    const now = await next()
    const start = performance.now()
    const { cpu, selected, cost, report, counts, trees, terrain } = await level.draw(
      route[n],
      time,
      undefined,
      k <= 0 ? 0 : dt,
      k === -warmup - 1,
    )
    if (k >= 0) times.push({ now, start })
    if (k >= intervals) break
    if (k < 0 && k !== -warmup - 1) continue
    const m = report.metrics
    const sample = {
      k,
      frame: report.frame,
      time,
      pose: route[n],
      cost,
      submission: report.submission,
      selected,
      cpu,
      trees,
      counts,
      terrain,
      draws: m['render.draw.calls'],
      triangles: m['render.geometry.triangles'],
      uploaded: m['render.streaming.upload.bytes'],
      size: report.renderSize,
      output: report.outputSize,
      deviceGeneration: report.timing?.deviceGeneration,
      cpuPass: Object.fromEntries(
        report.passes.filter((p) => p.state === 'ran' || p.state === 'part').map((p) => [p.pass, p.cpu]),
      ),
    }
    if (k < 0) cold = sample
    else frames.push(sample)
  }
  await level.device.idle()
  // Progress asynchronous GL queries without drawing more of the route.
  for (let j = 0; j < 12 && frames.some((f) => f.cost?.missing === 'pending'); j++) {
    await next()
    if (j % 2 === 0) await level.draw(route[intervals], 15, 1, 0, false)
  }
  level.trace.expire()
  return {
    cold,
    frames: frames.map((f, i) => ({
      ...f,
      now: times[i].now,
      ms: Math.round((times[i + 1].now - times[i].now) * 1000) / 1000,
      wall: times[i + 1].start - times[i].start,
    })),
    anomalies: level.trace.anomalies,
    limits: level.device.capabilities,
    ledger: level.owner.stats(),
    timings: level.raw,
  }
}

export function distribution(values) {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b)
  const percentile = (q) => finite[Math.ceil(finite.length * q) - 1] ?? null
  return { count: finite.length, median: percentile(0.5), p95: percentile(0.95), max: percentile(1) }
}
export function summarise(data) {
  const rows = data.frames
  const p = (fn) => distribution(rows.map(fn))
  const passNames = new Set(rows.flatMap((r) => Object.keys(r.cost?.passes ?? {})))
  return {
    requested: p((r) => r.ms),
    wall: p((r) => r.wall),
    cpu: p((r) => r.cpu),
    selected: p((r) => r.selected),
    gpu: p((r) => r.cost?.gpu),
    missing: [
      ...new Set(
        rows.filter((r) => r.cost?.missing !== null).map((r) => r.cost?.missing || 'unavailable'),
      ),
    ],
    passes: Object.fromEntries([...passNames].map((n) => [n, p((r) => r.cost?.passes[n]).p95])),
    submitted: p((r) => r.trees),
    triangles: p((r) => r.triangles),
    upload: p((r) => r.uploaded),
    transfer: rows.reduce((sum, r) => sum + r.uploaded, 0),
    anomalies: data.anomalies,
  }
}
