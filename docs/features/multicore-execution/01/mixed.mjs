// The same four physical workers serve either four whole columns together
// or two pairs of half columns at a time. No pool is created inside a worker.
import { check, compare, now, us, pairOrder, stats } from './common.mjs'
import { fixture, serialStep } from './meter.mjs'
import { install } from './transfer.mjs'
import { pool } from './pool.mjs'
export async function study(opts, record) {
  const n = 8192,
    ops = 32,
    count = 4
  const open = fixture(n, ops)
  const team = pool(count)
  try {
    const threads = (await team.all({ install: true })).map((r) => r.thread)
    async function arm(width) {
      const groupCount = width ? count / width : 0
      const tasks = []
      for (let offset = 0; width && offset < count; offset += width) {
        const lanes = team.lanes.slice(offset, offset + width)
        const all = (fn) => Promise.all(lanes.map((lane, i) => lane.call(fn(i))))
        tasks.push(await install({ lanes, all, offset }, 'shared', n, ops))
      }
      const worlds = Array.from({ length: 4 }, () => open(true))
      const elapsed = []
      const warm = opts.smoke ? 2 : 20,
        measured = opts.smoke ? 3 : 100
      try {
        // Distinct starting ticks make a cross-world swap observable.
        worlds.forEach((w, i) => {
          for (let k = 0; k < i; k++) serialStep(w, n, ops)
        })
        for (let round = 0; round < warm + measured; round++) {
          const start = now()
          if (!width) for (const w of worlds) serialStep(w, n, ops)
          else {
            for (const w of worlds) w.live.post(w.h, 'sample', 1)
            for (let i = 0; i < worlds.length; i += groupCount) {
              await Promise.all(
                tasks.map((task, j) => {
                  const w = worlds[i + j]
                  return task.run(w.input, w.buffer, false)
                }),
              )
            }
            for (const w of worlds) w.live.step(w.h)
          }
          const elapsedUs = us(now() - start)
          if (round >= warm) elapsed.push(elapsedUs)
          if (round === warm - 1 || round === warm + measured - 1)
            worlds.forEach((w, i) => w.verify(round + 1 + i))
        }
        return { width, elapsed, stats: stats(elapsed) }
      } finally {
        for (const w of worlds) w.close()
      }
    }
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [0, 2],
    ]) {
      const rows = []
      for (let i = 0; i < opts.pairs; i++) {
        const row = {}
        for (const side of pairOrder(i)) row[side] = await arm(side === 'a' ? a : b)
        rows.push(row)
      }
      await record({
        test: 'mixed',
        variant: a + '-to-' + b,
        n,
        ops,
        count,
        threads,
        worlds: 4,
        ...compare(rows),
      })
    }
  } finally {
    await team.close()
  }
}
if (WEB) globalThis.study = study
