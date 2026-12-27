// Reference arithmetic here uses only the epoch and authored frequencies.
import assert from 'node:assert/strict'
import { compileDomain } from '../../packages/engine/src/domains'
import { compileNetwork, replica } from '../../packages/engine/src/network'
import { hosting } from '../../packages/engine/src/public'
import { compileWorlds } from '../../packages/engine/src/worlds'
import { cash, counter, items, stock, trading } from '../network-counter'
import { buy, shopDefinition, shops, take } from './h2-fixed'

export const boundary = (n: number, hz = 120) => Math.round((n * 1e6) / hz)
export function pending(elapsed: number, steps: number) {
  let due = steps
  while (boundary(due + 1) <= elapsed) due++
  assert.ok(boundary(steps) <= elapsed)
  return {
    remaining: due - steps,
    lagUs: elapsed - boundary(steps),
    overdueUs: Math.max(0, elapsed - boundary(steps + 1)),
  }
}

export type Call = { through?: number; cap?: number; pause?: string[]; resume?: string[] }
export function calls(
  mode: 'once' | 'ten' | 'oneStep' | 'zero' | 'first',
  steps = 12,
  owners = 1,
): Call[] {
  const through = boundary(steps)
  switch (mode) {
    case 'once':
      return [{ through }]
    case 'ten':
      return Array.from({ length: Math.ceil(through / 10000) }, (_, i) => ({
        through: Math.min(through, (i + 1) * 10000),
      }))
    case 'oneStep':
      return [{ through, cap: 1 }, ...Array.from({ length: steps * owners - 1 }, () => ({ cap: 1 }))]
    case 'zero':
      return [{ through, cap: 0 }, {}]
    case 'first':
      return [{ through, cap: 1 }, {}]
  }
}

const ids = ['North', 'South']
const fields = [stock, cash, items]
const orders = [2, 1]
const hand = [
  [8, 20, 0],
  [6, 12, 2],
  [5, 8, 3],
]
const values = (step: number) => hand[Math.min(step, orders.length)]

function controls() {
  const direct = compileDomain(trading).create({ seed: 71 })
  const server = compileNetwork(counter()).server('Market', { seed: 71 })
  try {
    const player = replica('Ada')
    take(player.accept(take(server.join('Ada'))))
    const receipts = orders.map((n, i) => {
      const at = boundary(i)
      direct.run.advanceToTick(at)
      take(server.advanceToTick(at))
      take(direct.act('buy', n))
      const request = take(player.act('buy', n))
      const reply = take(server.exchange('Ada', request))
      assert.ok(reply.kind === 'receipt' && reply.result.ok)
      assert.deepEqual([reply.sequence, reply.tick], [i + 1, at])
      assert.deepEqual(take(server.exchange('Ada', request)), reply)
      const state = fields.map((f) => direct.run.read(f))
      assert.deepEqual(state, values(i + 1))
      assert.deepEqual(
        fields.map((f) => server.read(f)),
        state,
      )
      return { sequence: i + 1, inputUs: at, state }
    })
    return receipts
  } finally {
    direct.run.dispose()
    server.dispose()
  }
}

function doubleFunding() {
  const live = compileWorlds(shopDefinition('virtual').project).create()
  try {
    const handles = ids.map((id) => live.instantiate('Shop', id, 71))
    for (const h of handles) live.start(h)
    const prefix = handles.map(() => {
      assert.deepEqual(live.advance(0.1, 'virtual'), [])
      return handles.map((h) => live.inspect(h).steps)
    })
    assert.deepEqual(prefix, [
      [12, 12],
      [24, 24],
    ])
    return prefix
  } finally {
    live.close()
  }
}

function verify(tape: hosting.InputRecord, count: number) {
  assert.equal(tape.seed, 71)
  assert.equal(tape.steps.length, count)
  assert.ok(!tape.halted && !tape.pending.length)
  const admissions = tape.steps.flatMap((row) => row.admissions)
  const [join] = admissions
  assert.ok(join.kind === 'join' && join.peer === 'Ada' && join.seat === 'customer')
  assert.equal(admissions.length, orders.length + 1)
  for (const [i, entry] of admissions.slice(1).entries()) {
    assert.ok(entry.kind === 'submit')
    const { request, receivedUs, step, order } = entry
    const { roomId, ownerTerm, generation, session } = tape
    assert.deepEqual(request.scope, {
      roomId,
      ownerTerm,
      generation,
      session,
      participantId: join.participantId,
    })
    assert.deepEqual(
      [request.epoch, request.sequence, request.id, request.value, receivedUs, step, order],
      [1, i + 1, 'buy', orders[i], boundary(i), i + 1, i + 1],
    )
  }
  // The admission log can arrive in different bursts. Each deadline must
  // still consume the original input once and publish the same ordered result.
  return tape.steps.map(({ admissions: _, ...row }, i) => {
    const point = { steps: i + 1, positionUs: boundary(i + 1) }
    const inputUs = boundary(i)
    const where = tape.roomId + ' step ' + (i + 1)
    assert.deepEqual(
      [row.steps, row.inputUs, row.positionUs, row.throughOrder, row.values],
      [i + 1, inputUs, point.positionUs, Math.min(i + 1, 2), values(i + 1)],
      where,
    )
    assert.deepEqual(
      row.outputs.map((o) => [Math.round(o.time * 1e6), o.name, o.value]),
      i < 2 ? [[inputUs, 'supplied', orders[i]]] : [],
      where,
    )
    assert.deepEqual(
      row.finals,
      i < 2
        ? [
            {
              seat: 'customer',
              sequence: i + 1,
              result: { kind: 'final', step: i + 1, point, inputUs, status: 'applied' },
            },
          ]
        : [],
      where,
    )
    return row
  })
}

function pair(schedule: Call[], reverse = false, every = 1) {
  const events: unknown[] = []
  let now = 0
  const group = shops(
    'virtual',
    {
      nowUs: () => now,
      onOutput: ({ world, output }) =>
        events.push([world.id, Math.round(output.time * 1e6), output.name, output.value]),
    },
    reverse ? ids.toReversed() : ids,
  )
  let seq = 0
  const latest = new Map<string, number>()
  try {
    // Keep player input order fixed when changing the scheduler's room list.
    const members = ids.map((id) => {
      const room = take(group.room(id))
      const player = take(room.commands.join('customer', 'Ada'))
      const viewer = take(room.watch('customer', 'Ada'))
      const view = hosting.spectatorView(viewer)
      return { room, player, viewer, view }
    })
    for (const [i, n] of orders.entries()) {
      now = boundary(i)
      for (const { player } of members) {
        const request = buy(player, i + 1, n)
        const receipt = take(player.exchange(request))
        assert.ok(receipt.kind === 'accepted' && receipt.step === i + 1)
        assert.deepEqual(take(player.exchange(request)), receipt)
      }
    }
    const reports = schedule.map(({ through, cap, pause, resume }, i) => {
      const budget = cap === undefined ? {} : { maxSteps: cap }
      if (through !== undefined) now = through
      const sample =
        through === undefined
          ? undefined
          : {
              seq: ++seq,
              source: 'virtual' as const,
              atUs: now,
              ...(pause && { pause }),
              ...(resume && { resume }),
            }
      const report = take(sample ? group.sample(sample, budget) : group.drain(budget))
      assert.deepEqual(report.failures, [])
      if (sample) assert.equal(take(group.sample(sample, { maxSteps: 0 })), report)
      const points = ids.map((id, j) => {
        const r = report.rooms.find((row) => row.roomId === id)!
        const { viewer, view, player } = members[j]
        assert.equal(r.positionUs, boundary(r.steps))
        if ((i + 1) % every === 0 || i + 1 === schedule.length) {
          const frame = take(viewer.poll(view.after))
          take(view.accept(frame))
          const { ownerTerm, generation } = player.scope
          assert.deepEqual(frame.point, {
            roomId: id,
            ownerTerm,
            generation,
            steps: r.steps,
            positionUs: r.positionUs,
          })
          assert.equal(frame.packet.tick, r.positionUs)
          assert.deepEqual(
            fields.map((f) => view.read(f)),
            values(r.steps),
          )
          latest.set(id, frame.packet.cursor)
        }
        return {
          id,
          elapsedUs: r.elapsedUs,
          steps: r.steps,
          positionUs: r.positionUs,
          paused: r.paused,
          ...pending(r.elapsedUs, r.steps),
        }
      })
      return { atUs: report.atUs, points }
    })
    assert.equal(group.history().length, schedule.length)
    assert.deepEqual(
      events,
      orders.flatMap((n, i) => ids.map((id) => [id, boundary(i), 'supplied', n])),
    )
    const tapes = members.map(({ room, player }) => {
      const tape = take(room.control.record())
      for (const [i, n] of orders.entries()) {
        const result = take(player.exchange(buy(player, i + 1, n)))
        assert.ok(
          result.kind === 'final' && result.status === 'applied' && result.inputUs === boundary(i),
        )
      }
      return tape
    })
    return { tapes, reports, events, cursors: ids.map((id) => latest.get(id)) }
  } finally {
    take(group.close())
  }
}

export function fixedPartitions() {
  const purchases = controls()
  const doubled = doubleFunding()
  const ten = calls('ten')
  const control = calls('ten', 18)
  const paused = (from: number) =>
    control.map((row) => ({
      ...row,
      ...(row.through === from && { pause: ['North'] }),
      ...(row.through === from + 50000 && { resume: ['North'] }),
    }))
  const series = {
    once: pair(calls('once')),
    ten: pair(ten),
    tenEnd: pair(ten, false, Infinity),
    oneStep: pair(calls('oneStep', 12, 2), false, Infinity),
    zero: pair(calls('zero'), false, Infinity),
    reverse: pair(ten, true),
    everyFive: pair(ten, false, 5),
    uninterrupted: pair(control),
    pauseEarly: pair(paused(20000)),
    pauseLate: pair(paused(40000)),
  }
  const reference = series.uninterrupted.tapes.map((t) => verify(t, 18))
  for (const [mode, { tapes, reports }] of Object.entries(series)) {
    const manual = shops('manual')
    try {
      for (const [i, tape] of tapes.entries()) {
        const count = mode === 'uninterrupted' || (mode.startsWith('pause') && i === 1) ? 18 : 12
        const target = take(manual.room(ids[i]))
        const expected = reference[i].slice(0, count)
        assert.deepEqual(verify(tape, count), expected, mode)
        const replay = take(target.control.replay(structuredClone(tape)))
        assert.deepEqual(verify(replay, count), expected, mode + ' replay')
        const point = reports.at(-1)!.points[i]
        assert.deepEqual(
          [point.elapsedUs, point.steps, point.remaining, point.lagUs],
          [boundary(count), count, 0, 0],
          mode,
        )
      }
    } finally {
      take(manual.close())
    }
  }
  assert.deepEqual(series.ten.reports, series.reverse.reports)
  assert.deepEqual(series.ten.reports, series.everyFive.reports)
  assert.deepEqual(series.ten.reports, series.tenEnd.reports)
  for (const run of [series.once, series.tenEnd, series.oneStep, series.zero])
    assert.deepEqual(run.cursors, [1, 1])
  assert.deepEqual(series.ten.cursors, [10, 10])
  assert.deepEqual(series.everyFive.cursors, [2, 2])
  for (const [index, { points }] of series.oneStep.reports.entries()) {
    const counts = points.map((p) => p.steps)
    assert.deepEqual(counts, [Math.ceil((index + 1) / 2), Math.floor((index + 1) / 2)])
  }
  for (const [run, start] of [
    [series.pauseEarly, 20000],
    [series.pauseLate, 40000],
  ] as const) {
    for (const {
      atUs,
      points: [north, south],
    } of run.reports) {
      const active = atUs - Math.min(50000, Math.max(atUs - start, 0))
      assert.deepEqual(
        [north.elapsedUs, north.paused, south.elapsedUs],
        [active, atUs >= start && atUs < start + 50000, atUs],
      )
    }
  }
  // The same 100 ms are owed after a zero-budget call. The next observed
  // 10 ms sample need not have a deadline at the very end of the interval.
  assert.deepEqual(
    series.zero.reports[0].points.map((p) => p.remaining),
    [12, 12],
  )
  assert.ok(series.ten.reports.every((r) => r.points.every((p) => p.remaining === 0)))
  return {
    purchases,
    doubled,
    events: series.once.events,
    runs: Object.fromEntries(
      Object.entries(series).map(([key, { reports, cursors }]) => [key, { reports, cursors }]),
    ),
  }
}
if (import.meta.main) console.log(JSON.stringify(fixedPartitions()))
