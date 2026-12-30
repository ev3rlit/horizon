import { check, now, us, equal, cut, compare, stats, pairOrder } from './common.mjs'
import { pool } from './pool.mjs'
import { fixture, serialStep, trace, joinScore } from './meter.mjs'
import { install, communication } from './transfer.mjs'

async function arm(open, n, ops, kind, team, opts) {
  const pre = now()
  const w = open(kind !== 'stock')
  try {
    const remote = team ? await install(team, kind, n, ops) : null
    const setup = us(now() - pre),
      elapsed = [],
      coarse = []
    const warm = opts.smoke ? 2 : 50,
      samples = opts.smoke ? 6 : 500
    let first, block
    for (let j = 0; j < warm + samples; j++) {
      const t = now()
      if ((j - warm) % 100 === 0) block = t
      if (kind === 'stock') {
        w.live.post(w.h, 'sample', 1)
        w.live.step(w.h)
        w.observe()
      } else if (!team) serialStep(w, n, ops)
      else {
        w.live.post(w.h, 'sample', 1)
        await remote.run(w.input, w.buffer, false)
        if (!ops) joinScore(w.buffer, n)
        w.live.step(w.h)
        w.observe()
      }
      const end = now()
      if (j === 0) first = us(end - t)
      if (j < warm) continue
      elapsed.push(us(end - t))
      if ((j - warm) % 100 === 99) coarse.push(us(end - block))
    }
    w.verify(warm + samples)
    return { setup, first, elapsed, coarse, stats: stats(elapsed) }
  } finally {
    w.close()
  }
}
async function checkSame(open, n, ops, team, mode, opts) {
  const w = open(true),
    reference = open(false)
  try {
    const remote = team ? await install(team, mode, n, ops) : null
    const ticks = opts.smoke ? 2 : 12
    for (let t = 1; t <= ticks; t++) {
      reference.live.post(reference.h, 'sample', 1)
      reference.live.step(reference.h)
      reference.observe()
      if (team) {
        w.live.post(w.h, 'sample', 1)
        await remote.run(w.input, w.buffer, true)
        if (!ops) joinScore(w.buffer, n)
        w.live.step(w.h)
        w.observe()
      } else serialStep(w, n, ops)
      reference.verify(t)
      w.verify(t)
      equal(w.sim.causes, reference.sim.causes, 'causes')
      equal(w.snapshot(), reference.snapshot(), 'snapshot')
    }
    return { ticks, ...remote?.trace }
  } finally {
    w.close()
    reference.close()
  }
}
async function compareMode(open, n, ops, team, mode, opts) {
  const proof = await checkSame(open, n, ops, team, mode, opts)
  const rows = []
  for (let i = 0; i < opts.pairs; i++) {
    const row = {}
    for (const side of pairOrder(i)) {
      row[side] =
        side === 'a'
          ? await arm(open, n, ops, team ? 'batch' : 'stock', null, opts)
          : await arm(open, n, ops, mode, team, opts)
    }
    rows.push(row)
  }
  return {
    test: team ? (ops ? 'E2' : 'E3') : 'E0',
    n,
    ops,
    variant: mode,
    count: team?.lanes.length ?? 0,
    proof,
    ...compare(rows),
  }
}
async function withPool(count, record, fn) {
  const t = now()
  const team = pool(count)
  const lanes = await team.all({ install: true })
  const cold = us(now() - t)
  try {
    await fn(team)
  } finally {
    const end = now()
    await team.close()
    await record({
      test: 'lifetime',
      count,
      cold,
      close: us(now() - end),
      threads: lanes.map((l) => l.thread),
    })
  }
}
export async function study(opts, record) {
  const { smoke, platform } = opts
  const modes =
    typeof SharedArrayBuffer === 'function' ? ['copy', 'transfer', 'shared'] : ['copy', 'transfer']
  if (platform === 'plain') {
    check(!crossOriginIsolated && !modes.includes('shared'), 'isolation fallback')
    const open = fixture(1025, 1)
    await withPool(2, record, async (team) => {
      await record(await compareMode(open, 1025, 1, team, 'transfer', opts))
    })
    return
  }
  const counts = smoke ? [1, 2] : [1, 2, 4]
  for (const count of counts)
    await withPool(count, record, async (team) => {
      for (const bytes of smoke ? [0, 4096] : [0, 4096, 65536, 1048576]) {
        for (const mode of modes) await record(await communication(team, mode, bytes, opts))
      }
    })
  const sizes = smoke ? [65, 32] : [8192, 1025, 32]
  let chosen
  const queue = [...sizes.map((n) => [n, 1]), [sizes[0], 8], [sizes[0], 32], [sizes[0], 0]]
  for (const [n, ops] of queue) {
    const open = fixture(n, ops)
    if (ops === 1 && !smoke) await record(trace(open, n))
    await record(await compareMode(open, n, ops, null, 'batch', opts))
    const widths = ops ? [...counts].reverse() : [2, 1]
    const candidates = []
    for (const width of widths)
      await withPool(width, record, async (team) => {
        const scores = []
        for (const mode of chosen ?? modes) {
          const result = await compareMode(open, n, ops, team, mode, opts)
          candidates.push(result)
          await record(result)
          scores.push({ mode, latency: cut(result.rows.map((row) => row.b.stats.p95)) })
        }
        if (!chosen) {
          const best = Math.min(...scores.map((s) => s.latency))
          chosen = scores
            .sort((a, b) =>
              a.latency <= best * 1.05 && b.latency <= best * 1.05
                ? modes.indexOf(a.mode) - modes.indexOf(b.mode)
                : a.latency - b.latency,
            )
            .slice(0, 2)
            .map((x) => x.mode)
        }
      })
    if (
      n === 8192 &&
      candidates.some((g) => {
        if (
          g.count === 1 ||
          g.ratio > 0.8 ||
          !g.proof.overlap ||
          g.ratios.filter((x) => x < 1).length < 4
        )
          return false
        const single = candidates.find((s) => s.count === 1 && s.variant === g.variant)
        return (
          cut(g.rows.map((r) => r.b.stats.p99 / r.a.stats.p99)) <= 1.05 &&
          single &&
          cut(g.rows.map((r) => r.b.stats.p95)) < cut(single.rows.map((r) => r.b.stats.p95))
        )
      })
    )
      queue.push([4096, ops], [2048, ops], ...(ops === 1 ? [] : [[1025, ops]]))
  }
}
if (WEB) globalThis.study = study
