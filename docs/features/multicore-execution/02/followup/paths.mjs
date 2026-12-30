// Counterfactuals on archived wall times, never a substitute for an acceptance run.
import assert from 'node:assert/strict'
import { q, sum } from '../../04/metrics.mjs'

export function phase(packets, name) {
  assert.deepEqual(packets.map((p) => p[1]).sort(), [0, 1, 2, 3])
  const lanes = packets.map((p) => {
    const [
      kind,
      slot,
      generation,
      lease,
      ,
      op,
      rows,
      outgoing,
      incoming,
      ,
      issued,
      sent,
      start,
      end,
      received,
      done,
    ] = p
    assert(kind === 0 && op === name && rows === (name === 'run' ? 25 : 0))
    assert(
      0 <= issued &&
        issued <= sent &&
        sent <= received &&
        received <= done &&
        outgoing > 0 &&
        incoming > 0,
    )
    // Each duration is a difference on one clock. No host-worker epoch subtraction.
    const handler = end - start
    const outside = received - issued - handler
    assert(handler >= 0 && outside >= 0)
    return {
      slot,
      generation,
      lease,
      outgoing,
      incoming,
      issued,
      sent,
      start,
      end,
      received,
      done,
      handler,
      outside,
      port: done - received,
    }
  })
  const first = Math.min(...lanes.map((l) => l.issued))
  const last = lanes.reduce((a, b) => (a.done >= b.done ? a : b))
  return { name, lanes, first, last, span: last.done - first }
}

export function saving(group, field, fraction) {
  assert(['outside', 'handler'].includes(field) && fraction >= 0 && fraction <= 1)
  // Hold launch offsets and other durations fixed. A different lane can now finish last.
  return group.last.done - Math.max(...group.lanes.map((l) => l.done - fraction * l[field]))
}

export function split({ A, B }) {
  const a = sum(A.elapsed),
    b = sum(B.elapsed)
  assert(A.elapsed.length === 100 && B.elapsed.length === 100 && B.timing.length === 100)
  const cost = { checkpoint: 0, front: 0, between: 0, tail: 0 }
  for (const name of ['run', 'finish'])
    for (const part of ['lag', 'outside', 'handler', 'port']) cost[name + '_' + part] = 0
  const groups = [],
    slots = [0, 0, 0, 0]
  let otherLongest = 0
  for (const [index, { packets }] of B.timing.entries()) {
    const t = B.elapsed[index]
    if (index === 20 || index === 84) {
      assert.deepEqual(
        packets.map((p) => p[5]),
        ['checkpoint', 'run', 'finish'].flatMap((name) => Array(4).fill(name)),
      )
      cost.checkpoint += t // Whole rounds, including ordinary work in those rounds.
      continue
    }
    assert.equal(packets.length, 8)
    const run = phase(packets.slice(0, 4), 'run'),
      finish = phase(packets.slice(4), 'finish')
    assert(run.last.done <= finish.first && finish.last.done <= t)
    cost.front += run.first
    cost.between += finish.first - run.last.done
    cost.tail += t - finish.last.done
    slots[run.last.slot]++
    if (run.lanes.some((l) => l.handler > run.last.handler)) otherLongest++
    for (const g of [run, finish]) {
      groups.push(g)
      cost[g.name + '_lag'] += g.last.issued - g.first
      for (const key of ['outside', 'handler', 'port']) cost[g.name + '_' + key] += g.last[key]
    }
  }
  assert.equal(groups.length, 196)
  assert(Math.abs(sum(Object.values(cost)) - b) < 0.001, 'time conservation')
  return { a, b, cost, groups, slots, otherLongest }
}

export function scenarios(pairs) {
  const ratio = (remove) => q(pairs.map((p) => p.a / (p.b - remove(p))))
  const fixed = [
    ['observed', () => 0],
    ['checkpoint_rounds', (p) => p.cost.checkpoint],
    ['finish_span', (p) => sum(p.groups.filter((g) => g.name === 'finish').map((g) => g.span))],
    ['host_gaps', (p) => p.cost.front + p.cost.between + p.cost.tail],
  ].map(([intervention, remove]) => ({ intervention, ratio_zero_cost: ratio(remove) }))
  for (const [which, field] of [
    ['both', 'outside'],
    ['run', 'outside'],
    ['run', 'handler'],
    ['finish', 'outside'],
  ]) {
    const score = (r) =>
      ratio((p) =>
        sum(p.groups.map((g) => (which === 'both' || which === g.name ? saving(g, field, r) : 0))),
      )
    const maximum = score(1)
    let lo = 0,
      hi = 1000
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (score(mid / 1000) >= 1.5) hi = mid
      else lo = mid + 1
    }
    fixed.push({
      intervention: which + '_' + field,
      ratio_zero_cost: maximum,
      ratio_cut_25pct: score(0.25),
      ratio_cut_50pct: score(0.5),
      first_cut_pct_for_1_5: maximum < 1.5 ? 'unreachable' : lo / 10,
    })
  }
  return fixed
}

// Relative to the same worker's fastest trip in each direction. Subtract
// intervals on one clock at a time. A constant clock offset cancels.
export function finishDiagnostics(groups) {
  const bySlot = Object.groupBy(
    groups.flatMap((g) => g.lanes),
    (l) => l.slot,
  )
  const limits = []
  const bounds = Object.values(bySlot).map((jobs) => {
    const ref = jobs[0]
    assert(jobs.every((l) => l.generation === ref.generation && l.lease === ref.lease))
    const inbound = (l) => l.start - ref.start - (l.issued - ref.issued)
    const outbound = (l) => l.received - ref.received - (l.end - ref.end)
    const a = Math.min(...jobs.map(inbound)),
      b = Math.min(...jobs.map(outbound))
    // Unattributable part: the two unobserved, non-negative directional minima.
    const width = ref.outside + a + b
    assert(width >= -1, 'clock bounds')
    limits.push(width)
    return (l) => [inbound(l) - a - (l.sent - l.issued), outbound(l) - b]
  })
  const finishes = groups.filter((g) => g.name === 'finish')
  let slow = 0,
    before = 0,
    after = 0,
    unclear = 0
  for (const g of finishes) {
    if (g.span <= 10000) continue
    slow++
    if (g.lanes.some((l) => l.handler >= 100)) continue
    const [toHandler, toHost] = bounds[g.last.slot](g.last)
    // Require a strict majority of the whole finish span plus 1 us rounding allowance.
    if (toHandler > g.span / 2 + 1) before++
    else if (toHost > g.span / 2 + 1) after++
    else unclear++
  }
  const bytes = (key) => finishes.map((g) => sum(g.lanes.map((l) => l[key])))
  return {
    min_request_B: Math.min(...bytes('outgoing')),
    max_request_B: Math.max(...bytes('outgoing')),
    min_reply_B: Math.min(...bytes('incoming')),
    max_reply_B: Math.max(...bytes('incoming')),
    span_p50_us: q(finishes.map((g) => g.span)),
    span_p95_us: q(
      finishes.map((g) => g.span),
      0.95,
    ),
    min_uncertain_us: Math.min(...limits),
    max_uncertain_us: Math.max(...limits),
    over_10ms: slow,
    all_under_100us: before + after + unclear,
    before,
    after,
    unclear,
  }
}
