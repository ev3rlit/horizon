import { ok } from 'everlight-engine/result'
import { check, equal } from '../common.mjs'
import { plan, take, ready, request, session } from './terrain.mjs'

const both = ['hills', 'rock']
export function send(lane, seq, n, names, offset) {
  return lane.call({ op: 'fields@1', id: 0, seq, n, names, offset })
}
export function pending(report) {
  check(
    report.pending.length === 1 && !report.notices.length && !report.waiting.length,
    'expected pending',
  )
  return report.pending[0]
}

export function sameFields(expected, actual, tag) {
  equal(expected.length, actual.length, tag)
  for (let j = 0; j < expected.length; j++) {
    const { hills, rock, ...rest } = expected[j].published
    const { hills: a, rock: b, ...other } = actual[j].published
    equal(rest, other, tag + '.turn')
    equal(
      [expected[j].effects, expected[j].drops],
      [actual[j].effects, actual[j].drops],
      tag + '.receipts',
    )
    for (const [before, after] of [
      [hills, a],
      [rock, b],
    ]) {
      check(
        before instanceof Float32Array &&
          after instanceof Float32Array &&
          before.length === after.length,
        tag + '.length',
      )
      const l = new Uint32Array(before.buffer, before.byteOffset, before.length)
      const r = new Uint32Array(after.buffer, after.byteOffset, after.length)
      for (let i = 0; i < l.length; i++)
        if (l[i] !== r[i]) throw Error(tag + ' session ' + j + ' field bit mismatch at ' + i)
    }
  }
}
function rejects(result, code) {
  check(!result.ok && result.error.code === code, 'expected ' + code)
  return code
}
function clocks() {
  const graph = plan({ view: true })
  const scope = { id: 'clocks', generation: 1 }
  const order = []
  const host = {
    scope,
    initial: {},
    sources: {},
    authorize: (_, w) => ok({ [w.writes[0]]: w.writes[0] }),
    prepare({ work, ticket }) {
      order.push(work)
      if (work === 'hills') return { status: 'pending' }
      return work === 'rock' ? ready(ticket) : { status: 'ready', outputs: [] }
    },
    commit(turn) {
      order.push(turn[0].ticket.clock)
      return { status: 'committed', warnings: [] }
    },
    discard() {
      throw Error('unexpected discard')
    },
  }
  const conflict = rejects(
    graph.open({ ...host, authorize: (_, w) => ok({ [w.writes[0]]: 'alias' }) }),
    'execution.writeConflict',
  )
  const live = take(graph.open(host))
  try {
    const ticket = pending(take(live.advance(request(scope, 1))))
    take(live.advance(request(scope, 1, 'view')))
    take(live.complete({ ticket, result: ready(ticket) }))
    equal(order, ['hills', 'screen', 'view', 'rock', 'combine', 'author'], 'clock independence')
    return { order, conflict }
  } finally {
    live.dispose()
  }
}

export async function audit([a, b]) {
  const cases = clocks()
  const n = 16
  const serial = session(0, n)
  const s = session(0, n, true)
  const cancel = session(0, n, true)
  const stop = session(0, n, true)
  const graph = plan({ dependency: true })
  const chained = session(0, n, true, graph)
  const reference = session(0, n, false, graph)
  try {
    // Hold the first reply until the owner has received the second. Do not rely on a race.
    const first = pending(s.start(1))
    const waiting = send(a, 1, n, ['hills'])
    const reversed = {}
    Object.assign(reversed, (await send(b, 1, n, ['rock'])).body)
    check(!s.inspect().published, 'early publication')
    Object.assign(reversed, (await waiting).body)
    cases.delivered = Object.keys(reversed)
    const report = s.finish(first, reversed)
    equal(report, serial.start(1), 'notice')
    sameFields([serial.inspect()], [s.inspect()], 'reverse')
    cases.committed = report.notices[0].turn.map((job) => job.work)
    const previous = s.inspect().published
    const ticket = pending(s.start(2))
    const complete = (t) => s.live.complete({ ticket: t, result: ready(t) })
    cases.wrong = rejects(
      complete({ ...ticket, scope: { ...ticket.scope, generation: 2 } }),
      'execution.staleCompletion',
    )
    // Fail the second worker operation; only B is allowed to report that failure.
    const [hills, failed] = await Promise.allSettled([
      send(a, 2, n, ['hills']),
      send(b, 2, n, ['invalid']),
    ])
    check(
      hills.status === 'fulfilled' &&
        failed.status === 'rejected' &&
        String(failed.reason).includes('unknown field'),
      'fault injection',
    )
    const failure = s.finish(ticket, { ...hills.value.body, failure: true }).notices[0]
    check(
      failure.receipt.status === 'failed' &&
        failure.receipt.error.code === 'study.rock' &&
        !failure.outputs.length &&
        previous === s.inspect().published &&
        s.inspect().drops === 1 &&
        s.inspect().effects === 1,
      'failed turn leaked',
    )
    cases.failed = failure.turn.map((job) => job.work)
    const retry = pending(s.start(2))
    equal(retry, { ...ticket, attempt: ticket.attempt + 1 }, 'retry')
    cases.attempt = retry.attempt
    cases.stale = rejects(complete(ticket), 'execution.staleCompletion')
    const retried = s.finish(retry, (await send(a, 2, n, both)).body)
    cases.duplicate = rejects(complete(retry), 'execution.staleCompletion')
    equal(s.value(retried, 2), serial.value(serial.start(2), 2), 'retry result')
    equal(s.snapshot(), serial.snapshot(), 'retry state')
    cases.effects = s.inspect().effects
    cases.drops = s.inspect().drops

    const active = pending(cancel.start(1))
    const late = send(a, 1, n, both)
    cancel.close()
    await late
    cases.cancel = rejects(
      cancel.live.complete({ ticket: active, result: ready(active) }),
      'execution.closed',
    )
    equal(cancel.inspect(), { published: undefined, effects: 0, drops: 1 }, 'cancel')
    const stopped = stop.finish(pending(stop.start(1)), (await send(a, 1, n, both)).body, true)
    check(stopped.stopped && stop.inspect().effects === 0 && !stop.inspect().published.rock, 'stop')
    cases.stop = stopped.notices[0].turn.map((job) => job.work)
    equal(cases.stop, ['hills'], 'stop order')

    const head = pending(chained.start(1))
    const tail = pending(chained.finish(head, (await send(a, 1, n, ['hills'])).body))
    const after = chained.finish(tail, (await send(b, 1, n, ['rock'], chained.offset())).body)
    equal(after, reference.start(1), 'dependent notice')
    sameFields([reference.inspect()], [chained.inspect()], 'dependency')
    cases.dependent = after.notices[0].turn[1].reads.hills
    return cases
  } finally {
    for (const owner of [serial, s, cancel, stop, reference, chained]) owner.close()
  }
}
