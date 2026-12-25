import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  impact,
  spells as s,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'

const ok = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) assert.fail(JSON.stringify(r))
  return r.value
}
const mod = AbilityRuntime.processor()
const actors = [
  { id: 'Keeper', attributes: ['Body'], grants: ['Impact'] },
  { id: 'Visitor', attributes: ['Body'] },
]
const body = attributeSet('Body', { id: 'Health', base: 20 }, { id: 'Lift', base: 0 })
const base = { actors, definitions: [body] }
const content = (...fx: s.Recipe[]) => gameplay(s.install(base, s.impact, ...fx))

test('a contact guards both admission and direct application, retaining the signed caller ceiling', () => {
  const library = s.library(s.read(parse(stringify(s.impact))))
  assert.deepEqual(library.definitions, impact.definitions)
  const run = compileGame(content(), { processors: [mod] }).create()
  const owner = run.processor(mod).actor('Keeper'),
    other = run.processor(mod).actor('Visitor')
  const hit = (delta: number) =>
    owner.tryActivate(owner.readGrants()[0], other, {
      setByCaller: { 'Impact.Change': delta },
    })
  const protectedBy = ok(other.addTag('State.Invulnerable.Shield'))
  assert.equal(hit(-5).status, 'Rejected')
  assert.equal(
    other.apply('Impact.Damage', { source: owner, setByCaller: { 'Impact.Change': -5 } }).status,
    'Rejected',
  )
  ok(other.removeTag(protectedBy))
  ok(hit(8))
  assert.equal(other.read('Health'), 20)
  ok(hit(-5))
  assert.equal(other.read('Health'), 15)
  run.dispose()
})

test('a permanent bonus stays removable and a refreshing source can keep or restart its pulse', () => {
  for (const periodReset of ['Never', 'OnApplication'] as const) {
    const wing = s.effect('Wing', s.permanent(), s.grantTag('Flying'), s.change('Lift', 3))
    const gust = s.effect(
      'Gust',
      s.duration(s.seconds(2)),
      s.every(
        s.seconds(1),
        s.callerChange('Health', 'Breeze', { minimum: -3, maximum: 0, defaultValue: -8 }),
      ),
      s.stack({ by: s.source, maximum: 1, overflow: 'Refresh', periodReset }),
    )
    const plan = compileGame(content(wing, gust), { processors: [mod] })
    const run = plan.create(),
      bird = run.processor(mod).actor('Keeper')
    ok(bird.apply('Wing'))
    ok(bird.apply('Gust'))
    run.advanceTo(0.5)
    ok(bird.apply('Gust'))
    const copy = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
    for (const sim of [run, copy]) {
      const keeper = sim.processor(mod).actor('Keeper')
      sim.advanceTo(1)
      assert.equal(keeper.read('Health'), periodReset === 'Never' ? 17 : 20)
      sim.advanceTo(2.5)
      assert.equal(keeper.read('Health'), 14)
      sim.advanceTo(50)
      assert.equal(keeper.read('Lift'), 3)
      assert.equal(keeper.readTagCount('Flying'), 1)
      ok(keeper.removeEffects({ definition: 'Wing' }))
      assert.equal(keeper.read('Lift'), 0)
      assert.equal(keeper.readTagCount('Flying'), 0)
      sim.dispose()
    }
  }
})

test('a named calculation links through the host and keeps a private copy of its JSON inputs', () => {
  const input = { strength: [7] }
  const push = s.effect('Push', s.execute('wind.up-draft', input))
  input.strength[0] = 91
  const game = content(s.read(parse(stringify(push))))
  assert.equal(compileGameResult(game, { processors: [mod] }).ok, false)
  const wind = AbilityRuntime.processor(
    {},
    {
      extensions: {
        executions: {
          'wind.up-draft': {
            validate(parameters) {
              assert.deepEqual(parameters, { strength: [7] })
            },
            outputs: () => ['Lift'],
            execute(context, output) {
              output.modify('Lift', (context.parameters.strength as number[])[0])
            },
          },
        },
      },
    },
  )
  const run = compileGame(game, { processors: [wind] }).create()
  const bird = run.processor(wind).actor('Keeper')
  ok(bird.apply('Push'))
  assert.equal(bird.read('Lift'), 7)
  run.dispose()
})

test('misplaced timing, inverted ranges, unknown keys and executable data never reach the runtime', () => {
  const duration = s.duration(s.seconds(1))
  const expect = (code: string, ...parts: [s.EffectPart, ...s.EffectPart[]]) => {
    const out = s.libraryResult(s.effect('Wind', ...parts))
    assert.ok(!out.ok)
    assert.equal(out.error.code, 'spells.' + code)
  }
  expect('ConflictingDuration', duration, s.permanent())
  expect('ConflictingDuration', s.permanent(), duration)
  expect('MissingPeriod', s.permanent(), s.execute('Lift'))
  expect('MissingPeriod', duration, s.stack({ by: s.source, maximum: 1, periodReset: 'Never' }))
  expect('MixedTiming', duration, s.every(s.seconds(1), s.damage(1)), s.callerChange('Health', 'Power'))
  assert.throws(() => s.effect('Wind', s.callerChange('Health', 'Breeze', { minimum: 3, maximum: 1 })))
  assert.throws(() => s.effect('Wind', s.execute('wind.-lift')))
  assert.throws(() => s.ability('Open', s.unlessTargetHas('Invalid..Tag'), s.cue('Bell')))
  assert.throws(
    () =>
      s.readEffect({
        version: 1,
        kind: 'effect',
        id: 'Bad',
        parts: [{ kind: 'execute', id: 'X', parameters: { f: () => 2 } }],
      }),
    TypeError,
  )
})
