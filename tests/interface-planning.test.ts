import assert from 'node:assert/strict'
import test from 'node:test'
import { compileWorlds, type WorldSnapshot } from 'everlight-engine/worlds'
import {
  comparePlans,
  judgeGoalSet,
  previewPlan,
  type GoalFrame,
  type PlanGoal,
  type PlanSelection,
} from 'everlight-engine/interface'
import {
  component,
  emit,
  entity,
  event,
  game,
  increment,
  ref,
  sequence,
  algebra,
  when,
} from '../packages/engine/src/composition/index.js'

const policy: PlanSelection = {
  strategy: { kind: 'best', prefer: 'max' },
  limits: { coin: 8 },
  limit: 2,
  orders: [],
}
const choices = [
  { id: 'B', score: 3 },
  { id: 'A', score: 3 },
]
const forecast = ({ score }: { score: number }) => ({ score, satisfied: true, cost: { coin: 6 } })

test('P4-A · hard limits precede preference, ties use stable IDs, explicit plans never substitute', () => {
  for (const rows of [choices, [...choices].reverse()]) {
    assert.equal(comparePlans(policy, rows, forecast).selected, 'A')
    const explicit: PlanSelection = { ...policy, strategy: { kind: 'explicit', id: 'B' } }
    assert.equal(comparePlans(explicit, rows, forecast).selected, 'B')
    const simulation = ({ id }: { id: string }) =>
      id === 'B' ? { score: 999, cost: { coin: 9 }, satisfied: true } : forecast({ score: 2 })
    assert.equal(comparePlans(policy, rows, simulation).selected, 'A')
    assert.equal(comparePlans(explicit, rows, simulation).selected, undefined)
  }
  const values = [
    { id: 'high', score: 8 },
    { id: 'low', score: 3 },
  ]
  assert.equal(comparePlans(policy, values, forecast).selected, 'high')
  assert.equal(
    comparePlans({ ...policy, strategy: { kind: 'best', prefer: 'min' } }, values, forecast).selected,
    'low',
  )
})

test('P4-A · a duplicate candidate or ambiguous quote cannot rank as free', () => {
  assert.throws(() => comparePlans(policy, [choices[0], choices[0]], forecast))
  for (const cost of [
    { coin: -1 },
    { coin: NaN },
    { coin: 0, mana: 0 },
    { coin: 0.1 },
    { mana: 1 },
    {},
  ] as Record<string, number>[])
    assert.throws(() => comparePlans(policy, choices, () => ({ cost, score: 1, satisfied: true })))
  assert.throws(() => comparePlans(policy, choices, () => ({ ...forecast({ score: 1 }), id: 'A' })))
  assert.throws(() =>
    comparePlans(policy, choices, () => ({ ...forecast({ score: 1 }), reason: 'rejected' })),
  )
})

test('P4-B · independent reach and simultaneous satisfaction use different witnesses, including same-time commits', () => {
  const frames: GoalFrame[] = [
    { commit: 0, timeUs: 0, conditions: { hp: true, shield: false } },
    { commit: 1, timeUs: 0, conditions: { hp: false, shield: true } },
  ]
  const hp = { mode: 'reach', when: 'hp' } as const
  const shield = { mode: 'reach', when: 'shield' } as const
  const both = { mode: 'reach', when: { all: ['hp', 'shield'] } } as const
  assert.equal(judgeGoalSet({ all: [hp, shield] }, frames, 0, true), 'met')
  assert.equal(judgeGoalSet(both, frames, 0, true), 'missed')
  assert.equal(judgeGoalSet({ any: [both, { all: [hp, shield] }] }, frames, 0, true), 'met')
  assert.equal(
    judgeGoalSet({ mode: 'maintain', when: { any: ['hp', 'shield'] } }, frames, 0, true),
    'met',
  )
  assert.equal(judgeGoalSet({ mode: 'at', when: { all: ['hp', 'shield'] } }, frames, 0, true), 'missed')
  assert.throws(() => judgeGoalSet(both, [frames[0], { ...frames[1], generation: 4 }], 0, true))
})

test('P4-B · any keeps open alternatives pending, a lost observation is not a definite miss', () => {
  const a = { mode: 'maintain', when: 'a' } as const
  const b = { mode: 'reach', when: 'b' } as const
  const sample = [{ commit: 0, timeUs: 0, conditions: { a: false, b: null } }]
  assert.equal(judgeGoalSet({ any: [a, b] }, sample, 0, false), 'pending')
  assert.equal(judgeGoalSet({ any: [a, b] }, sample, 0, true), 'unknown')
  assert.equal(judgeGoalSet({ all: [a, b] }, sample, 0, false), 'missed')
  assert.equal(
    judgeGoalSet(
      { any: [a, b] },
      [{ commit: 0, timeUs: 0, conditions: { a: false, b: true } }],
      0,
      false,
    ),
    'met',
  )
  assert.equal(
    judgeGoalSet(
      { any: [a, b] },
      [{ commit: 0, timeUs: 0, conditions: { a: false, b: false } }],
      0,
      true,
    ),
    'missed',
  )
  for (const invalid of [
    null,
    { all: null },
    { any: [] },
    { mode: 'at', when: { any: ['hp'], all: ['hp'] } },
  ])
    assert.throws(() => judgeGoalSet(invalid as PlanGoal, [], 0, false))
})

test('P4-B · unresolved original orders suppress alternative forecasts and report the unsearched range', () => {
  for (const status of ['accepted', 'unknown', 'pending', 'unexpected']) {
    const result = comparePlans({ ...policy, orders: [{ status }] }, choices, () =>
      assert.fail('must not run'),
    )
    assert.deepEqual(result, { stop: 'unconfirmed', candidates: [], unchecked: ['B', 'A'] })
  }
  assert.deepEqual(
    comparePlans({ ...policy, limit: 0 }, choices, () => assert.fail('empty budget')),
    { stop: 'limit', candidates: [], unchecked: ['B', 'A'] },
  )
})

const balance = ref('Counter', 'balance')
const project = {
  version: 1,
  definitions: [
    {
      id: 'room',
      clock: { source: 'manual', hz: 10 },
      game: game(
        entity(
          'Counter',
          component('balance', 3),
          when(
            event('buy'),
            sequence(
              increment(balance, -1),
              emit('pay', balance),
              emit('file', balance),
              emit('send', balance),
            ),
          ),
        ),
      ),
    },
  ],
}
const world = compileWorlds(project)
const replay = { steps: 1, inputs: [{ step: 0, event: 'buy' }] }
const effects = { pay: 'capture', file: 'capture', send: 'capture' } as const

test('P4-C · two independent replay worlds collect payment, file and transport requests without publishing them', (t) => {
  const runtime = world.create()
  t.after(() => runtime.close())
  const main = runtime.instantiate('room', 'live', 73)
  const calls = { pay: 0, file: 0, send: 0 }
  runtime.subscribe(main, ({ output }) => calls[output.name as keyof typeof calls]++)
  runtime.start(main)
  const before = runtime.snapshot(main)
  const stats = runtime.stats()
  for (let branch = 0; branch < 2; branch++) {
    const result = previewPlan(world, before, replay, effects)
    assert.equal(result.inspection.mode, 'prediction')
    assert.deepEqual(
      result.requests.map(({ output }) => [output.name, output.value]),
      [
        ['pay', 2],
        ['file', 2],
        ['send', 2],
      ],
    )
    assert.deepEqual(calls, { pay: 0, file: 0, send: 0 })
    assert.deepEqual(runtime.snapshot(main), before)
    assert.deepEqual(runtime.stats(), stats)
  }
  runtime.post(main, 'buy')
  runtime.step(main)
  assert.deepEqual(calls, { pay: 1, file: 1, send: 1 })
  assert.equal(runtime.read(main, balance), 2)
})

test('P4-C · reject undeclared or unisolated effects and unsupported checkpoints before opening a branch', (t) => {
  const r = world.create()
  t.after(() => r.close())
  const main = r.instantiate('room', 'main')
  r.start(main)
  const snapshot = r.snapshot(main)
  let opens = 0
  const tracked = {
    ...world,
    create: <T>() => {
      opens++
      return world.create<T>()
    },
  }
  for (const effect of ['external', 'unknown'] as const) {
    assert.throws(
      () => previewPlan(tracked, snapshot, replay, { ...effects, send: effect }),
      /plan\.unisolated/,
    )
  }
  assert.throws(
    () => previewPlan(tracked, snapshot, replay, { pay: 'capture', send: 'capture' }),
    /plan\.undeclaredOutput/,
  )
  assert.throws(() =>
    previewPlan(
      tracked,
      { ...snapshot, profile: 'opaque' } as unknown as WorldSnapshot,
      replay,
      effects,
    ),
  )
  const custom = compileWorlds(project, { algebra: algebra() })
  assert.throws(
    () => previewPlan({ ...custom, create: tracked.create }, snapshot, replay, effects),
    /world\.unsupported/,
  )
  assert.equal(opens, 0)
  assert.deepEqual(r.snapshot(main), snapshot)
})
