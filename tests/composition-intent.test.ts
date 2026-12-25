import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import { clock, instant, seconds } from '../packages/engine/src/chrono'
import {
  entity,
  component,
  emit,
  ref,
  when,
  every,
  increment,
  sequence,
  library,
  defineFeature,
  compileGame,
  verifyReplay,
  event,
  reject,
  fail,
} from '../packages/engine/src/composition'
import { compileScenario, scenario, cueAt } from '../packages/engine/src/scenario'
import {
  intent,
  vary,
  expectValue,
  expectOutput,
  expectIssue,
  solveIntent,
  evaluateIntent,
  editScenario,
} from '../packages/engine/src/intent'

const hp = ref('Scout', 'hp')
const env = {
  features: library({
    regen: defineFeature(
      z
        .strictObject({
          amount: z.number().min(0).max(100),
          interval: z.number().min(0.001).default(1),
        })
        .describe('Recover health on each pulse'),
      ({ amount, interval }) =>
        entity(
          'Scout',
          component('hp', 50),
          when(every(seconds(interval)), sequence(increment('hp', amount), emit('healed', hp))),
          when(event('deny'), reject('zone.sealed')),
          when(event('break'), fail('pump.dry')),
        ),
    ),
    lamp: defineFeature(z.strictObject({}), () => entity('Lamp', component('glow', 0))),
  }),
}
const epoch = clock(instant('2026-12-19T00:00:00Z'))
const base = scenario({ clock: epoch, seed: 271 }, env.features.use('regen', { amount: 3 }))
const checks = [
  expectValue(seconds(0.999999), hp, 50),
  expectValue(seconds(1), hp, 55),
  expectValue(seconds(3), hp, 65),
  expectOutput(seconds(0), 'healed', { count: 0 }),
  expectOutput(seconds(3), 'healed', { value: 65, entity: 'Scout' }),
]
const request = intent(base, checks, vary(0, 'amount', [0, -5, 4, 5, 9]), vary(0, 'interval', [2, 3]))
test('Discover trusted features, generate candidates, compile, compare independent runs and undo the smallest successful edit', () => {
  const hits = env.features.search('health')
  assert.deepEqual(
    hits.map((h) => h.use),
    ['regen'],
  )
  assert.ok(
    z
      .object({ properties: z.object({ amount: z.object({ maximum: z.literal(100) }) }) })
      .safeParse(hits[0].input).success,
  )
  assert.equal(env.features.search('interval')[0].use, 'regen')
  assert.deepEqual(env.features.search('notExisting'), [])
  const initial = evaluateIntent(request, env)
  assert.ok(initial.ok && !initial.value.passed)
  const reader = declarationReader((doc) => solveIntent(doc, env))
  const result = solveIntent(request, env)
  assert.ok(result.ok)
  assert.deepEqual(result, reader.json(JSON.stringify(request)))
  assert.deepEqual(result, reader.yaml(stringify(request)))
  const { source, change, undo, ir, report, verification } = result.value
  assert.equal(report.passed, true)
  assert.deepEqual(
    report.outputs.map((o) => [o.time, o.value]),
    [
      [1, 55],
      [2, 60],
      [3, 65],
    ],
  )
  assert.deepEqual(
    report.changes.map((c) => c.after),
    [55, 60, 65],
  )
  assert.equal(verification.outputs, 3)
  assert.deepEqual(source.compose, [{ use: 'regen', options: { amount: 5 } }])
  assert.equal(change.edits.length, 1)
  assert.deepEqual(editScenario(base, change), { ok: true, value: source })
  assert.deepEqual(editScenario(source, undo), { ok: true, value: base })
  const stale = editScenario(base, undo)
  assert.equal(!stale.ok && stale.error.code, 'intent.conflict')
  const run = compileScenario(ir).create()
  run.advanceTo(3)
  assert.equal(run.read(hp), 65)
  assert.deepEqual(base.compose, [{ use: 'regen', options: { amount: 3 } }])
  assert.deepEqual(compileGame(ir.game).graph.rules[0].emits, ['healed'])
})
test('A missing optional field, a wrong type and same-tick failures can be evaluated without mutating the original', () => {
  const broken = scenario({ clock: epoch }, { use: 'regen', options: { amount: 'many' } })
  const repaired = solveIntent(intent(broken, vary(0, 'amount', [5]), checks), env)
  assert.ok(repaired.ok)
  const choose = solveIntent(
    intent(base, vary(0, 'interval', [0.5, 2]), expectValue(seconds(2), hp, 53)),
    env,
  )
  assert.ok(choose.ok)
  assert.deepEqual(editScenario(choose.value.source, choose.value.undo), { ok: true, value: base })
  const events = scenario(base, cueAt(seconds(1), 'deny'), cueAt(seconds(1), 'break'))
  const checks2 = [
    expectValue(seconds(1), hp, 53),
    expectIssue(seconds(1), 'zone.sealed', 'rejection'),
    expectIssue(seconds(1), 'pump.dry', 'failure'),
  ]
  const valid = solveIntent(intent(events, checks2), env)
  assert.ok(valid.ok)
  assert.equal(valid.value.change.edits.length, 0)
  assert.equal(valid.value.verification.interruptions, 2)
  const missed = solveIntent(intent(events, checks2.slice(0, 2)), env)
  assert.equal(!missed.ok && missed.error.cause?.code, 'pump.dry')
})
test('Unmet expectations, unsafe edits, unknown signals, duplicate options and over-budget searches are explicit data', () => {
  const failed = solveIntent(intent(base, checks), env)
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'intent.unsatisfied')
  assert.deepEqual(failed.error.path, ['goals', 1])
  assert.equal(failed.error.context.actual, 53)
  for (const [doc, code] of [
    [intent(base, checks, vary(1, 'amount', [5])), 'intent.target'],
    [intent(base, checks, vary(0, 'amount', [4]), vary(0, 'amount', [5])), 'intent.duplicate'],
    [intent(base, expectValue(seconds(1), ref('Other', 'x'), 0)), 'intent.signal'],
    [{ ...request, choices: [{ ...request.choices[0], option: '__proto__' }] }, 'schema.invalid'],
    [{ ...request, choices: [{ ...request.choices[0], option: 'constructor' }] }, 'schema.invalid'],
    [
      { ...request, source: { ...base, compose: [{ use: 'missing', options: {} }] }, choices: [] },
      'schema.invalid',
    ],
  ] as const) {
    const result = solveIntent(doc, env)
    assert.equal(!result.ok && result.error.code, code, JSON.stringify(result))
  }
  const limited = solveIntent(request, env, { candidates: 2 })
  assert.equal(!limited.ok && limited.error.code, 'intent.budget')
  const bounded = solveIntent(request, env, { frames: 2 })
  assert.equal(!bounded.ok && bounded.error.code, 'intent.budget')
  assert.ok(!Object.hasOwn({}, 'polluted'))
})
test('Irregular checkpoints and original cue boundaries share a replay clock', () => {
  const plan = compileScenario(base, env)
  const v = verifyReplay(plan.ir.game, { through: 3, samples: [0, 0.2, 1, 1, 1.5, 3] })
  assert.ok(v.ok)
  assert.equal(v.value.frames, 6)
  assert.equal(v.value.outputs, 3)
})
