import { check, equal } from './common.mjs'
import {
  component,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  frequency,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  seconds,
  system,
  when,
} from 'everlight-engine/composition'
import { compileTrials, trial, trials } from 'everlight-engine/trials'
import { compileExecution } from 'everlight-engine/execution'
import { ok } from 'everlight-engine/result'
function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function rows(kind) {
  const meters = Array.from({ length: 32 }, (_, i) =>
    entity(
      'Meter' + i,
      component('reading', i),
      derive(
        'double',
        multiply(2, kind === 'cross' && i === 31 ? ref('Meter0', 'reading') : ref('reading')),
      ),
    ),
  )
  const target = kind === 'shared' ? ref('Meter0', 'reading') : 'reading'
  const update = increment(target, kind === 'divide' ? divide(1, payload()) : payload())
  const effects = kind === 'emit' ? [update, emit('out')] : [update]
  const input = game(meters, system('Receive', matching('reading'), when(event('sample'), ...effects)))
  const stream = trial('line', {
    through: 1,
    inputs: [
      cue(seconds(0), 'sample', kind === 'divide' ? 0 : 1, ...(kind === 'target' ? ['Meter31'] : [])),
    ],
  })
  const plan = compileTrials(trials(input, ref('Meter31', 'double'), stream))
  const decision = take(
    plan.select({
      mode: 'parallel',
      pool: {
        size: 4,
        run: () => {
          throw Error('unplanned work')
        },
      },
    }),
  )
  check(decision.selected === (kind === 'clean' ? 'parallel' : 'serial'), kind)
  return {
    kind,
    selected: decision.selected,
    reason: decision.reason,
    ranges: decision.jobs.map((j) => j.rows),
  }
}
function dependency(fail) {
  const scope = { id: 'line', generation: 1 }
  const work = (inputs, outputs) => ({ executor: 'cpu', inputs, outputs, effects: [], writes: [] })
  const unit = (id, from = []) => ({
    kind: 'unit',
    id,
    clock: 'sim',
    when: frequency(1),
    work: id,
    reads: Object.fromEntries(
      from.map((child) => [child, { mode: 'same', from: { child, port: 'value' } }]),
    ),
  })
  const root = {
    kind: 'group',
    pause: 'inherit',
    id: 'root',
    inputs: {},
    outputs: {},
    children: [unit('result', ['move', 'fuel']), unit('fuel', ['move']), unit('move')],
  }
  const plan = take(
    compileExecution(
      { version: 1, root, sources: {}, maps: {} },
      {
        work: {
          move: work({}, { value: 'state' }),
          fuel: work({ move: 'state' }, { value: 'state' }),
          result: work({ move: 'state', fuel: 'state' }, {}),
        },
        contracts: { state: 'value' },
      },
    ),
  )
  const calls = []
  let position = 0,
    reserve = 10000,
    next = 0,
    fuel = 0,
    commits = 0,
    drops = 0
  const s = take(
    plan.open({
      scope,
      initial: {},
      sources: {},
      authorize: () => ok({}),
      prepare(j) {
        calls.push(j.work)
        if (j.work === 'move') {
          next = position + 2
          return { status: 'pending' }
        }
        check(j.reads.move.at === j.ticket.at && next === position + 2, 'must read current position')
        if (j.work === 'fuel') {
          if (fail) throw Error('injected fuel failure')
          fuel = reserve - next
          return { status: 'ready', outputs: [stamp(j.ticket)] }
        }
        check(j.reads.fuel.at === j.ticket.at && fuel === 9998, 'stale fuel')
        return { status: 'ready', outputs: [] }
      },
      commit() {
        position = next
        reserve = fuel
        commits++
        return { status: 'committed', warnings: [] }
      },
      discard() {
        drops++
      },
    }),
  )
  function stamp(t) {
    return { scope, at: t.at, source: [...t.path, 'value'], revision: t.run, clock: t.clock }
  }
  try {
    const request = { scope, clock: 'sim', through: 1000000, seq: 1, inputs: [], cuts: {} }
    const [ticket] = take(s.advance(request)).pending
    take(s.advance(request))
    equal(calls, ['move'], 'pending dependency')
    const completion = { ticket, result: { status: 'ready', outputs: [stamp(ticket)] } }
    const wrong = s.complete({
      ...completion,
      ticket: { ...ticket, scope: { ...scope, generation: 2 } },
    })
    check(!wrong.ok && wrong.error.code === 'execution.staleCompletion', 'wrong generation')
    const receipt = take(s.complete(completion)).notices[0].receipt
    const duplicate = s.complete(completion)
    check(!duplicate.ok && duplicate.error.code === 'execution.staleCompletion', 'duplicate')
    equal([position, reserve, commits, drops], fail ? [0, 10000, 0, 1] : [2, 9998, 1, 0], 'commit')
    equal(calls, fail ? ['move', 'fuel'] : ['move', 'fuel', 'result'], 'dependency order')
    return {
      calls,
      position,
      reserve,
      commits,
      drops,
      status: receipt.status,
      stale: wrong.error.code,
      duplicate: duplicate.error.code,
    }
  } finally {
    s.dispose()
  }
}
export async function study(_, record) {
  const expected = { rows: [0, 1, 2], events: ['a', 'b'], generation: 3 }
  const rejected = []
  for (const [name, change] of Object.entries({
    missing: { rows: [0, 1] },
    order: { events: ['b', 'a'] },
    stale: { generation: 2 },
    negativeZero: { rows: [-0, 1, 2] },
  })) {
    try {
      equal(expected, { ...expected, ...change }, 'control')
    } catch {
      rejected.push(name)
    }
  }
  check(rejected.length === 4, 'blind comparator')
  await record({
    test: 'counterexamples',
    rejected,
    decisions: ['clean', 'cross', 'shared', 'target', 'divide', 'emit'].map(rows),
    dependent: [dependency(false), dependency(true)],
  })
}
if (WEB) globalThis.study = study
