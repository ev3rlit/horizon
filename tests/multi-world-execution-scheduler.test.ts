import assert from 'node:assert/strict'
import test from 'node:test'
import { frequency } from '../packages/engine/src/composition'
import { compileExecution } from '../packages/engine/src/execution'
import { createExecutionScheduler, openExecutionWorld } from '../packages/engine/src/worlds'
import type { Result } from '../packages/engine/src/result'

function get<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const plan = get(
  compileExecution(
    {
      version: 1,
      sources: {},
      maps: {},
      root: {
        id: 'root',
        kind: 'group',
        inputs: {},
        outputs: {},
        pause: 'inherit',
        children: [120, 60, 10].map((hz) => ({
          kind: 'unit',
          id: 'step' + hz,
          when: frequency(hz),
          work: 'step',
          clock: 'sim',
          reads: {},
        })),
      },
    },
    {
      work: { step: { inputs: {}, outputs: {}, writes: [], effects: [], executor: 'cpu' } },
      contracts: {},
    },
  ),
)
const entry = (id: string) => ({
  world: get(
    openExecutionWorld(plan, {
      scope: { id, generation: 1 },
      state: { count: 0 },
      work: {
        step: (s) => ({ state: { count: s.count + 1 } }),
      },
    }),
  ),
  clock: 'sim',
})

test('shared cap counts complete instants, deferred owner goes first, and advance(0) drains debt', () => {
  const a = entry('arena'),
    b = entry('battle')
  const s = get(createExecutionScheduler([a, { ...b, execution: { priority: 10 } }]))
  const first = get(s.advance(0.1, 'virtual', { maxSteps: 1 }))
  assert.equal(first.notices.length, 1)
  assert.equal(first.notices[0].turn[0].ticket.scope.id, 'battle')
  assert.equal(get(s.inspect('arena')).deferred, 1)
  const second = get(s.advance(0, 'virtual', { maxSteps: 1 }))
  assert.equal(second.notices[0].turn[0].ticket.scope.id, 'arena')
  assert.equal(get(s.advance(0)).notices.length, 22)
  assert.equal(get(s.advance(0)).notices.length, 0)
  for (const e of [a, b]) {
    assert.equal(e.world.read().tick, 12)
    assert.equal(e.world.read().state.count, 19)
    assert.equal(e.world.read().at, 100000)
  }
})

test('visibility and pause do not add hidden time; background and local caps carry pending requests', () => {
  const a = entry('game'),
    b = entry('field')
  const s = get(
    createExecutionScheduler([
      { ...a, execution: { visibility: 'visible' } },
      { ...b, execution: { maxSteps: 4, backgroundSteps: 1 } },
    ]),
  )
  get(s.setVisible('game', false))
  get(s.setVisible('field', false))
  get(s.advance(0.1))
  assert.equal(get(s.inspect('game')).elapsed, 0)
  assert.equal(get(s.inspect('field')).steps, 1)
  get(b.world.setPaused(true))
  get(s.advance(1))
  get(b.world.setPaused(false))
  get(s.setVisible('field', true))
  assert.equal(get(s.advance(0)).notices.length, 4)
  assert.equal(get(s.inspect('field')).elapsed, 100000)
  get(s.advance(0.1))
  for (let i = 0; i < 5; i++) get(s.advance(0))
  assert.equal(get(s.inspect('field')).steps, 24)
  assert.equal(get(s.inspect('game')).steps, 0)
  assert.equal(
    createExecutionScheduler([{ ...entry('discard'), execution: { catchUp: 'discard' } }]).ok,
    false,
  )
})

test('input-only clocks consume a timestamped tape before later deadlines, even after a zero budget', () => {
  const p = get(
    compileExecution(
      {
        version: 1,
        maps: {},
        sources: { press: { clock: 'sim', contract: 'event' } },
        root: {
          id: 'root',
          kind: 'group',
          inputs: { press: { port: 'press' } },
          outputs: {},
          pause: 'inherit',
          children: [
            {
              id: 'attack',
              kind: 'unit',
              clock: 'sim',
              when: { kind: 'event', from: { port: 'press' } },
              work: 'hit',
              reads: {},
            },
          ],
        },
      },
      {
        contracts: { event: 'event' },
        work: { hit: { executor: 'cpu', inputs: {}, outputs: {}, writes: [], effects: [] } },
      },
    ),
  )
  const scope = { id: 'test', generation: 0 }
  const world = get(
    openExecutionWorld(p, {
      scope,
      state: { hits: 0 },
      work: { hit: (s) => ({ state: { hits: s.hits + 1 } }) },
      sources: { press: { scope, source: ['press'] } },
    }),
  )
  const inputs = [10000, 10000, 12000].map((at, i) => ({
    at,
    revision: i,
    clock: 'sim',
    source: ['press'],
    scope,
  }))
  const s = get(createExecutionScheduler([{ world, clock: 'sim', inputs }]))
  assert.equal(get(s.advance(0.1, 'virtual', { maxSteps: 0 })).notices.length, 0)
  assert.equal(world.read().state.hits, 0)
  assert.equal(get(s.advance(0, 'virtual', { maxSteps: 1 })).notices[0].turn.length, 2)
  assert.equal(world.read().at, 10000)
  assert.equal(get(s.advance(0.1)).notices.length, 1)
  assert.equal(world.read().at, 12000)
  assert.equal(get(s.advance(0)).notices.length, 0)
  assert.equal(world.read().state.hits, 3)

  // Event deadlines can straddle the release watermark by exactly one microsecond.
  const other = get(
    openExecutionWorld(p, {
      scope,
      state: { hits: 0 },
      work: { hit: (s) => ({ state: { hits: s.hits + 1 } }) },
      sources: { press: { scope, source: ['press'] } },
    }),
  )
  const timeline = [999999, 1000000, 2000000].map((at, i) => ({ ...inputs[i], at }))
  const bounded = get(
    createExecutionScheduler([{ world: other, clock: 'sim', bounded: true, inputs: timeline }]),
  )
  for (const [seconds, expected, blocked] of [
    [2, 1000001, true],
    [0, 1000000, false],
  ] as const) {
    get(bounded.advance(seconds, 'virtual', { maxSteps: 1 }))
    const d = get(bounded.diagnostics(scope.id))
    assert.deepEqual([d.retained, d.timeBlocked], [expected, blocked])
  }
})

test('elapsed time is scaled and charged to the selected source; injected budgets split turns safely', () => {
  let tick = 0
  const game = entry('slow')
  const s = get(
    createExecutionScheduler([{ ...game, time: { source: 'realtime', scale: 0.5 } }], () => tick++),
  )
  get(s.advance(1))
  assert.equal(get(s.inspect('slow')).elapsed, 0)
  const batch = get(s.advance(0.2, 'realtime', { budgetMs: 3 }))
  assert.ok(batch.notices.length > 0 && batch.notices.length < 12)
  assert.equal(batch.failures.length, 0)
  get(s.advance(0, 'realtime'))
  assert.equal(game.world.read().at, 100000)
  assert.equal(game.world.read().tick, 12)
})

test('each shared remainder rotates after the last attempt, regardless of registration order', () => {
  for (const ids of [
    ['east', 'west'],
    ['west', 'east'],
    ['c', 'a', 'b'],
  ]) {
    for (let maxSteps = 0; maxSteps <= 4; maxSteps++) {
      const owners = ids.map(entry)
      const s = get(createExecutionScheduler(owners))
      const sorted = [...ids].sort()
      for (let i = 0; i < 60; i++) {
        const t = (n: number) => Math.round((n * 1e6) / 60)
        const r = get(s.advance((t(i + 1) - t(i)) / 1e6, 'virtual', { maxSteps }))
        assert.deepEqual(
          r.notices.map((n) => n.turn[0].ticket.scope.id),
          Array.from({ length: maxSteps }, (_, j) => sorted[(maxSteps * i + j) % ids.length]),
        )
        const counts = owners.map((e) => e.world.read().tick)
        assert.ok(Math.max(...counts) - Math.min(...counts) <= 1)
      }
      assert.equal(get(s.advance(0)).notices.length, 120 * ids.length - 60 * maxSteps)
    }
  }
})

test('each source keeps its own rotation; removing the last id leaves its lexical successor first', () => {
  const owners = ['a', 'b', 'c'].map(entry)
  const s = get(
    createExecutionScheduler([...owners, { ...entry('real'), time: { source: 'realtime' } }]),
  )
  const first = get(s.advance(0.1, 'virtual', { maxSteps: 2 }))
  assert.deepEqual(first.attempts, ['a', 'b'])
  get(owners[1].world.setPaused(true))
  get(s.advance(0.1, 'realtime', { maxSteps: 1 }))
  assert.equal(get(s.inspect('c')).deferred, 1)
  assert.deepEqual(get(s.advance(0, 'virtual', { maxSteps: 2 })).attempts, ['c', 'a'])
  get(owners[1].world.setPaused(false))
  assert.deepEqual(get(s.advance(0, 'virtual', { maxSteps: 1 })).attempts, ['b'])
  get(owners[2].world.setPaused(true))
  assert.deepEqual(get(s.advance(0, 'virtual', { maxSteps: 2 })).attempts, ['a', 'b'])
  assert.equal(get(s.inspect('c')).deferred, 0)
})

test('visibility excludes funding while a zero background limit and local caps preserve debt', () => {
  for (const mode of ['pause', 'hide', 'zero']) {
    const e = entry('east'),
      w = entry('west')
    const s = get(
      createExecutionScheduler([
        e,
        { ...w, execution: mode === 'zero' ? { backgroundSteps: 0 } : { visibility: 'visible' } },
      ]),
    )
    const toggle = (active: boolean) =>
      get(mode === 'pause' ? w.world.setPaused(!active) : s.setVisible('west', active))
    toggle(false)
    const first = get(s.advance(1, 'virtual', { maxSteps: 3 }))
    assert.deepEqual(first.attempts, ['east', 'east', 'east'])
    assert.equal(first.funding[1].status, mode === 'zero' ? 'accepted' : 'excluded')
    assert.equal(get(s.inspect('west')).deferred, 0)
    toggle(true)
    assert.deepEqual(get(s.advance(0.016667, 'virtual', { maxSteps: 3 })).attempts, [
      'west',
      'east',
      'west',
    ])
    assert.equal(get(s.advance(0)).attempts.length, mode === 'zero' ? 238 : 118)
    assert.equal(w.world.read().tick, mode === 'zero' ? 122 : 2)
  }
  const s = get(
    createExecutionScheduler([
      { ...entry('east'), execution: { maxSteps: 1 } },
      { ...entry('west'), execution: { maxSteps: 3 } },
    ]),
  )
  assert.deepEqual(get(s.advance(0.1, 'virtual', { maxSteps: 4 })).attempts, [
    'east',
    'west',
    'west',
    'west',
  ])
  assert.equal(get(s.diagnostics('east')).reason, 'local')
  assert.equal(get(s.inspect('east')).deferred, 0)
})

test('failed turns spend one opportunity, carry their scope and instant, and cannot be checkpointed', () => {
  for (const maxSteps of [1, 2]) {
    const east = get(
      openExecutionWorld(plan, {
        scope: { id: 'east', generation: 1 },
        state: { count: 0 },
        work: {
          step() {
            throw new Error('failure')
          },
        },
      }),
    )
    const s = get(createExecutionScheduler([{ world: east, clock: 'sim' }, entry('west')]))
    const r = get(s.advance(0.1, 'virtual', { maxSteps }))
    assert.deepEqual(r.attempts, maxSteps === 1 ? ['east'] : ['east', 'west'])
    assert.equal(r.failures.length, 1)
    assert.deepEqual(r.failures[0].path, ['worlds', 0, 'root', 'step120'])
    assert.equal(r.failures[0].context.at, 8333)
    assert.equal(r.failures[0].context.id, 'east')
    assert.equal(east.read().tick, 0)
    assert.equal(s.snapshot().ok, false)
    assert.deepEqual(get(s.advance(0, 'virtual', { maxSteps: 1 })).attempts, ['west'])
  }
})

test('time limits admit complete turns and replay integer cutoffs without reading the timer', () => {
  let tick = 0
  const pair = () => [entry('east'), entry('west')]
  const s = get(createExecutionScheduler(pair(), () => tick++))
  const limits = { maxSteps: 3, budgetMs: 3 }
  const r = get(s.advance(0.1, 'virtual', limits))
  assert.deepEqual(r.attempts, ['east', 'west'])
  assert.equal(get(s.diagnostics('east')).reason, 'time')
  const replay = get(createExecutionScheduler(pair(), () => assert.fail('wall time during replay')))
  const restored = get(replay.advance(0.1, 'virtual', limits, { replay: [...r.attempts].reverse() }))
  assert.deepEqual(restored.attempts, r.attempts)
  assert.deepEqual(restored.notices, r.notices)
  const rest = get(s.advance(0))
  assert.equal(rest.attempts.length, 22)
  assert.deepEqual(rest.notices, get(replay.advance(0)).notices)
  assert.deepEqual(restored.funding, r.funding)
  const samples = [0, 1, 1, 4]
  const local = get(
    createExecutionScheduler([{ ...entry('local'), execution: { budgetMs: 2 } }], () =>
      samples.shift()!,
    ),
  )
  assert.deepEqual(get(local.advance(0.1, 'virtual', { budgetMs: 3 })).attempts, ['local'])
  assert.equal(get(local.diagnostics('local')).reason, 'time')
})

test('shared and local 8.333 ms deadlines stop at 24.999 ms and replay without a clock', () => {
  for (const local of [false, true]) {
    const owners = () => [{ ...entry('arena'), execution: local ? { budgetMs: 8.333 } : {} }]
    const limits = local ? {} : { budgetMs: 8.333 }
    const samples = local ? [16.666] : [16.666, 16.666]
    const live = get(createExecutionScheduler(owners(), () => samples.shift() ?? 24.999))
    const turn = get(live.advance(0.1, 'virtual', limits))
    assert.deepEqual(turn.attempts, ['arena'])
    assert.equal(get(live.diagnostics('arena')).reason, 'time')
    const replay = get(createExecutionScheduler(owners(), () => assert.fail('clock during replay')))
    const restored = get(replay.advance(0.1, 'virtual', limits, { replay: turn.attempts }))
    assert.deepEqual(restored.notices, turn.notices)
    assert.equal(get(replay.diagnostics('arena')).reason, 'time')
  }
})

test('time pressure preserves fractional state, freezes the current request and only re-funds a refusing owner', () => {
  const s = get(
    createExecutionScheduler(['east', 'west'].map((id) => ({ ...entry(id), bounded: true }))),
  )
  const at = (id: string) => get(s.diagnostics(id))
  const fund = (seconds: number, maxSteps: number, ids?: string[]) =>
    get(s.advance(seconds, 'virtual', { maxSteps }, { fund: ids }))
  assert.equal(fund(2.000001, 0, ['east']).failures[0].code, 'world.timePressure')
  assert.deepEqual([at('east').timeBlocked, at('east').seq, at('east').retained], [false, 0, 0])
  fund(1.999999, 0, ['east'])
  assert.equal(at('east').timeBlocked, false)
  fund(0.000001, 0, ['east'])
  assert.deepEqual(
    [at('east').retained, at('east').through, at('east').timeBlocked],
    [2000000, 1999999, true],
  )
  const refused = fund(0.1, 0)
  assert.deepEqual(
    refused.funding.map((f) => [f.from, f.elapsed, f.status]),
    [
      [2000000, 2000000, 'refused'],
      [0, 100000, 'accepted'],
    ],
  )
  assert.equal(at('east').seq, 1)
  assert.equal(at('east').remaining, 240)
  fund(0, 131)
  assert.deepEqual(
    [at('west').remaining, at('east').timeBlocked, at('east').retained],
    [0, true, 1008333],
  )
  fund(0, 1)
  assert.deepEqual([at('east').timeBlocked, at('east').retained], [false, 1000000])
  const retry = fund(0.1, 1000, ['east'])
  assert.deepEqual(
    retry.funding.map((f) => [f.status, f.elapsed]),
    [
      ['accepted', 2100000],
      ['skipped', 100000],
    ],
  )
  assert.deepEqual([at('east').retained, at('west').retained, at('east').remaining], [0, 0, 0])
  assert.equal(fund(0, 0).attempts.length, 0)
})

test('a closed interval without any due work carries no time debt', () => {
  const s = get(createExecutionScheduler([entry('east'), entry('west')]))
  get(s.advance(0.008))
  const d = get(s.diagnostics('east'))
  assert.deepEqual(
    [d.elapsed, d.through, d.position, d.retained, d.remaining, d.nextDue],
    [8000, 8000, 0, 0, 0, 8333],
  )
  get(s.advance(0.492, 'virtual', { maxSteps: 0 }))
  assert.deepEqual(get(s.advance(0, 'virtual', { maxSteps: 1 })).attempts, ['east'])
  const r = get(s.advance(0))
  assert.equal(r.attempts[0], 'west')
  assert.equal(r.attempts.length, 119)
  assert.equal(get(s.advance(0)).attempts.length, 0)
})
