// The page clock can round a single call down to zero in Chrome. Capture a separate,
// isolated run using the browser profiler's monotonic wall timestamps in microseconds.
// An empty span measures the cost of tracing. Never subtract it or average over calls.
import assert from 'node:assert/strict'
import { once } from 'node:events'

export function intervals(events, id) {
  assert.equal(events.length, 2000, 'Missing or duplicate Chrome timestamps: ' + id)
  const raw = []
  for (let i = 0; i < events.length; i += 2) {
    const a = events[i],
      b = events[i + 1]
    assert.equal(a.message, id)
    assert.equal(b.message, 'end')
    assert(Number.isSafeInteger(a.ts) && Number.isSafeInteger(b.ts))
    assert(a.ts <= b.ts && (i === 0 || a.ts >= events[i - 1].ts))
    raw.push((b.ts - a.ts) / 1000)
  }
  return {
    n: 1,
    p95: raw.slice().sort((a, b) => a - b)[949],
    zeros: raw.filter((x) => x === 0).length,
    raw,
  }
}

export async function traceCalls(page, evaluate, args) {
  const client = await page.context().newCDPSession(page)
  const marks = []
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.name !== 'TimeStamp' || e.cat !== 'devtools.timeline') continue
      const message = e.args?.data?.message
      if (['empty', 'call', 'end'].includes(message))
        marks.push({ ts: e.ts, pid: e.pid, tid: e.tid, message })
    }
  })
  try {
    await client.send('Tracing.start', {
      categories: '-*,devtools.timeline',
      transferMode: 'ReportEvents',
    })
    const result = await page.evaluate(evaluate, { ...args, trace: true })
    const done = once(client, 'Tracing.tracingComplete')
    await client.send('Tracing.end')
    const [event] = await done
    assert(!event.dataLossOccurred)
    assert.equal(marks.length, 4000)
    assert(marks.every(({ pid, tid }) => pid === marks[0].pid && tid === marks[0].tid))
    const empty = intervals(marks.slice(0, 2000), 'empty')
    const individual = intervals(marks.slice(2000), 'call')
    const resolution = 0.001
    const enough =
      individual.zeros === 0 && individual.p95 >= 2 * resolution && individual.p95 > empty.p95
    return {
      ...result,
      clock: 'Chrome TimeStamp (wall)',
      unit: 'ms',
      resolution,
      empty,
      individual,
      enough,
      microseconds: marks.map((e) => e.ts - marks[0].ts),
    }
  } finally {
    await client.detach()
  }
}
