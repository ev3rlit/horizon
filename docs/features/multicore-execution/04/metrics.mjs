// Reduce each arm independently, then take the median of the five ratios.
export const sum = (x) => x.reduce((s, v) => s + v, 0)
export const q = (x, p = 0.5) => x.slice().sort((a, b) => a - b)[Math.ceil(p * x.length) - 1]
const stats = (x) => ({ low: Math.min(...x), median: q(x), high: Math.max(...x) })
export function series(a, b) {
  const den = a.map((v) => q(v, 0.95)),
    num = b.map((v) => q(v, 0.95))
  const p95 = den.map((v, i) => num[i] / v)
  const p99 = a.map((v, i) => q(b[i], 0.99) / q(v, 0.99))
  const speed = a.map((v, i) => sum(v) / sum(b[i]))
  return {
    a: q(den),
    b: q(num),
    p95: stats(p95),
    p99: stats(p99),
    speed: stats(speed),
    faster: p95.filter((v) => v < 1).length,
    wins: speed.filter((v) => v > 1).length,
    aSum: q(a.map(sum)),
    bSum: q(b.map(sum)),
    pairs: { p95, p99, speed },
  }
}
export function summarize(doc) {
  const { meta, cfg, pairs } = doc
  const { n, kind, workers } = cfg
  const reduce = (extract, filter = () => true) =>
    series(
      ...['A', 'B'].map((side) =>
        pairs.map((r) => extract(r[side]).filter((_, i) => filter(r[side], i))),
      ),
    )
  const elapsed = (arm) => arm.elapsed,
    busy = (arm) => arm.timing.map((s) => s.host),
    submitted = (arm) => arm.submitted
  const ratio = reduce(elapsed)
  const out = {
    stage: meta.stage,
    platform: meta.platform,
    family: meta.family,
    id: cfg.id,
    cfg,
    ratio,
    clock: meta.context.resolutionUs,
    minLoad: Math.min(...pairs.flatMap((p) => [p.point.load[0], p.stopped.load[0]])),
    maxLoad: Math.max(...pairs.flatMap((p) => [p.point.load[0], p.stopped.load[0]])),
    thresholds: [],
    status: 'record',
    hash: pairs[0].B.hash,
    bytes: Math.max(
      ...pairs.flatMap((p) => [p.A, p.B]).map((a) => a.stopped?.high ?? a.selection?.peakBytes ?? 0),
    ),
  }
  function gate(label, passed) {
    if (!passed) out.thresholds.push(label)
    out.status = out.thresholds.length ? 'miss' : 'pass'
  }
  const reg = () => gate('p95', ratio.p95.median <= 1.05)
  const fast = () => {
    gate('p95', ratio.p95.median <= 0.8)
    gate('wins', ratio.faster >= 4)
    gate('p99', ratio.p99.median <= 1.05)
  }
  const throughput = () => {
    gate('throughput', ratio.speed.median >= 1.5)
    gate('wins', ratio.wins >= 4)
    gate('p99', ratio.p99.median <= 1.05)
  }
  if (['stock', 'sync', 'fallback', 'prior', 'auto', 'worldAuto'].includes(kind)) reg()
  if (kind === 'batch') {
    if (n === 8192) fast()
    else reg()
  }
  if (kind === 'screen') {
    out.screen = {}
    for (const name of ['all', 'grid', 'pair']) {
      const view = (arm, i) => name === 'all' || arm.modes[i] === name
      const result = {
        round: reduce(elapsed, view),
        host: reduce(busy, view),
        submit: reduce(submitted, view),
      }
      out.screen[name] = result
      if (name === 'all') {
        gate('250ms', result.round.b <= 250000)
        gate('host', result.host.p95.median <= 0.7)
        gate('submit', result.submit.p95.median <= 1.05)
      }
    }
  }
  if (kind === 'joint') {
    out.jobs = {
      villages: reduce((a) => a.world),
      sessions: reduce((a) => a.execution),
      handoff: stats(pairs.map((p) => p.A.handoff)),
    }
  }
  if (
    (kind === 'resident' || kind === 'worldProfile') &&
    meta.platform === 'node' &&
    n === 100 &&
    workers === 4
  )
    gate('throughput', ratio.speed.median >= 1.5)
  if (meta.platform === 'web') {
    if ((kind === 'sessions' || kind === 'executionProfile') && n === 32 && workers === 4) throughput()
    if (kind === 'prepare' && n === 64 && workers === 2) fast()
  }
  if (meta.family === 'meter') {
    out.blocks = reduce((a) => a.blocks)
    const unresolved = pairs.filter((p) =>
      ['A', 'B'].some((side) => q(p[side].elapsed, 0.95) <= out.clock || q(p[side].elapsed) === 0),
    ).length
    out.unresolved = unresolved
    if (unresolved > 0 || !Number.isFinite(out.ratio.p95.median)) {
      out.thresholds.push('resolution')
      out.status = 'unresolved'
    }
  }
  if (pairs[0].B.timing?.length) {
    const byPacket = pairs.flatMap((p) => p.B.timing)
    const resident = byPacket.filter((p) => p.packets.length > 0)
    const work = []
    let overlap = 0
    for (const t of resident) {
      const jobs = t.packets.filter((p) => p[6] > 0)
      if (
        jobs.some((p) =>
          jobs.some((b) => b[1] !== p[1] && Math.max(p[12], b[12]) < Math.min(p[13], b[13])),
        )
      )
        overlap++
      work.push(Math.max(0, ...jobs.map((p) => p[13] - p[12])))
    }
    out.parts = {
      front: q(byPacket.map((t) => t.front)),
      window: q(byPacket.map((t) => t.untilReply)),
      commit: q(byPacket.map((t) => t.commit)),
      host: q(byPacket.map((t) => t.host)),
      overlap,
      maxWorker: q(work) ?? 0,
      sent: q(byPacket.map((t) => sum(t.packets.map((p) => p[7])))),
      reply: q(byPacket.map((t) => sum(t.packets.map((p) => p[8])))),
      transferred: q(byPacket.map((t) => sum(t.packets.map((p) => p[9])))),
      packets: q(byPacket.map((t) => t.packets.length)),
    }
  }
  return out
}
export function compareWidth(row, rows) {
  const { kind, workers, n } = row.cfg
  if (
    row.platform !== 'web' ||
    !['sessions', 'prepare', 'executionProfile'].includes(kind) ||
    workers === 1 ||
    row.status === 'record'
  )
    return
  const type = kind === 'executionProfile' ? 'sessions' : kind
  const one = rows.find(
    (r) => r.id === [type, n, 1].join('-') && r.platform === row.platform && r.stage === row.stage,
  )
  if (!one) {
    row.thresholds.push('width-not-run')
    row.status = 'incomplete'
    return
  }
  row.widthRatio = type === 'sessions' ? row.ratio.bSum / one.ratio.bSum : row.ratio.b / one.ratio.b
  if (row.widthRatio >= 1) {
    row.status = 'miss'
    row.thresholds.push('width')
  }
}
