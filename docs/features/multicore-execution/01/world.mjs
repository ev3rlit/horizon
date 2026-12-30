import { open } from './village.mjs'
import { check, now, us, equal, stats, compare, wait, pairOrder } from './common.mjs'
import { pool, overlaps } from './pool.mjs'

const nextFrame = () => new Promise((r) => requestAnimationFrame(r))
const flatten = (replies) => replies.flatMap((r) => r.body)
function distribute(n, size) {
  return (i) => ({
    op: 'open',
    start: Math.floor((n * i) / size),
    size: Math.floor((n * (i + 1)) / size) - Math.floor((n * i) / size),
  })
}
async function verify(team, n, rounds) {
  const size = team.lanes.length
  const serial = open({ start: 0, size: n })
  await team.all(distribute(n, size))
  try {
    for (let i = 0; i < rounds; i++) {
      const data = { from: 86 + i }
      const replies = await team.all(data)
      serial.next(data)
      check(new Set(replies.map((r) => r.thread)).size === size, 'worker count')
      const all = flatten(await team.all({ op: 'read' }))
      equal(all, serial.read(), 'world.' + (87 + i))
    }
  } finally {
    serial.close()
    await team.all({ op: 'close' })
  }
  return n * rounds
}
async function run(team, n, screen, smoke, slow) {
  const start = now()
  const init = distribute(n, team?.lanes.length ?? 1)
  const local = team ? null : open(init(0))
  if (team) await team.all(init)
  const setup = us(now() - start)
  const warm = smoke ? 2 : 20,
    samples = smoke ? 4 : 100
  const elapsed = [],
    host = [],
    submitted = [],
    late = [],
    work = [],
    modes = []
  let overlap = 0,
    base = now(),
    first
  let final
  try {
    for (let i = 0; i < warm + samples; i++) {
      const view = screen ? ((smoke ? i % 2 === 0 : i % 20 < 10) ? 'grid' : 'pair') : null
      if (screen) {
        if (i === warm) base = now() - i * 250
        await wait(Math.max(0, base + i * 250 - now()))
      }
      const data = { from: 86 + i, view, slow }
      const t = now()
      const job = team?.all(data)
      const sent = now()
      const results = team ? await job : undefined
      const receive = now()
      const rows = team ? results.map((r) => r.body) : [local.next(data)]
      check(
        rows.every((r) => r.tick === 87 + i),
        'out-of-order',
      )
      const shown = view ? rows.flatMap((row) => row.shown) : null
      const done = now()
      if (!i) first = us(done - t)
      if (screen) {
        await nextFrame()
        screen.submit(view, shown, 87 + i)
      }
      const frame = now()
      if (i < warm) continue
      elapsed.push(us(done - t))
      host.push(
        us(
          team
            ? sent - t + (done - receive) + results.reduce((t, r) => t + (r.handle ?? 0), 0)
            : done - t,
        ),
      )
      if (screen) {
        modes.push(view)
        submitted.push(us(frame - t))
        late.push(us(frame - (base + i * 250)))
      }
      if (results) {
        if (overlaps(results)) overlap++
        work.push(results.map((r) => r.work))
      }
    }
    final = team ? flatten(await team.all({ op: 'read' })) : local.read()
  } finally {
    if (team) await team.all({ op: 'close' })
    else local.close()
  }
  return {
    final,
    data: { setup, first, elapsed, stats: stats(elapsed), host, submitted, late, modes, work, overlap },
  }
}
export async function study(opts, record) {
  const { smoke, pairs } = opts
  const screen = SCREEN ? (await import('./display.mjs')).display() : null
  // One world has one owner. A larger pool would leave idle workers.
  const cases = screen
    ? [[100, 4]]
    : smoke
      ? [[10, 2]]
      : [
          [1, 1],
          [10, 1],
          [10, 2],
          [10, 4],
          [100, 1],
          [100, 2],
          [100, 4],
          [100, 4, 40],
        ]
  try {
    for (const [n, count, slow = 0] of cases) {
      const start = now()
      const team = pool(count)
      const rows = []
      let checked, cold, close
      try {
        const first = await team.all(distribute(n, count))
        cold = us(now() - start)
        const threads = first.map((r) => r.thread)
        await team.all({ op: 'close' })
        checked = await verify(team, n, smoke ? 1 : 14)
        for (let pair = 0; pair < pairs; pair++) {
          const runs = {}
          for (const key of pairOrder(pair))
            runs[key] = await run(key === 'a' ? null : team, n, screen, smoke, slow)
          equal(runs.a.final, runs.b.final, 'final')
          rows.push({ a: runs.a.data, b: runs.b.data })
          console.log('pair', n, count, pair + 1)
        }
        const stopping = now()
        await team.close()
        close = us(now() - stopping)
        await record({
          test: 'E4',
          variant: screen ? 'display' : slow ? 'skew' : 'resident',
          n,
          count,
          slow,
          checked,
          cold,
          threads,
          close,
          gpu: screen?.gpu,
          ...compare(rows, true),
        })
      } catch (e) {
        await team.close()
        throw e
      }
    }
  } finally {
    screen?.close()
  }
}
if (WEB) globalThis.study = study
