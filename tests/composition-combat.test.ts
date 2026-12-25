import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  compileGame,
  entity,
  event,
  expandGame,
  game,
  gameResult,
  increment,
  override,
  ref,
  rule,
  seconds,
  targeted,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { combatant, strike, abilities, energyPool, vitality } from '../packages/engine/src/gameplay'
import {
  command,
  compileDomain,
  domain,
  flash,
  sphere,
  sweep,
  tone,
} from '../packages/engine/src/domains'
import { behavior, compileBehavior, onRejection, perform } from '../packages/engine/src/ai'
import { plugins, needs, registry } from '../packages/engine/src/plugins'
import { clock, instant } from '../packages/engine/src/chrono'
import { reviewer } from '../packages/engine/src/review'

function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}

const ranger = { id: 'Ranger', health: 7, energy: 5 }
const tower = { id: 'Tower', health: 10, shielded: true }
const lighthouse = { id: 'Light', health: 7 }
const arrow = { id: 'arrow', actor: 'Ranger', cost: 3, damage: 6, cooldown: '250ms' }
const select = plugins(needs('gameplay.abilities', 1))
const sources = [ranger, tower, lighthouse].map((options) => ({ use: 'combatant', options }))
const action = { use: 'strike', options: arrow }
const source = { version: 1, compose: [...sources, action] }
const registryWithAbilities = registry(abilities)
const points = ref('Ranger', 'energy')
const remaining = ref('Tower', 'health')
const shield = ref('Tower', 'shield')

test('Role parts, feature results and a selected data file all expose the same ordinary game', () => {
  const features = registryWithAbilities.link(select).features
  assert.deepEqual(
    features.search().map((x) => x.use),
    ['combatant', 'strike'],
  )
  const character = value(combatant(ranger))
  assert.deepEqual(character, entity('Ranger', vitality(7), energyPool(5)))
  assert.deepEqual(value(combatant(lighthouse)), entity('Light', vitality(7)))
  const spec = value(
    gameResult(combatant(ranger), combatant(tower), combatant(lighthouse), strike(arrow)),
  )
  assert.deepEqual(expandGame(features, source), spec)
  assert.deepEqual(value(features.expandResult(source)), [...spec.entities, ...spec.systems])
  const copy = JSON.parse(JSON.stringify(spec))
  const run = compileGame(copy).create()
  failure(run.trySend('arrow'), 'input.targetRequired')
  const blocked = failure(run.trySend('arrow', 1, 'Tower'), 'target.shielded')
  assert.deepEqual(blocked.context.details, { shield: 1 })
  assert.equal(run.read(points), 5)
  assert.equal(run.nextTick, null)
  assert.equal(run.read(shield), 1)
  run.send('shield', { up: 0 }, 'Tower')
  assert.equal(run.send('arrow', 1, 'Tower')[0].value, 4)
  assert.equal(run.read(points), 2)
  failure(run.trySend('arrow', 1, 'Light'), 'ability.cooldown')
  assert.equal(run.nextTick, 250000)
  run.advanceToTick(250000)
  failure(run.trySend('arrow', 1, 'Light'), 'ability.resource')
  assert.equal(run.nextTick, null)
  run.send('rest', 1, 'Ranger')
  assert.equal(run.send('arrow', 1, 'Light')[0].value, 1)
  assert.equal(run.read(remaining), 4)
  assert.equal(run.read(points), 2)
  const special = entity(
    'Ranger',
    character,
    override(rule('rest', when(targeted(event('rest')), increment('energy', 1)))),
  )
  const custom = compileGame(game(special, spec.entities.slice(1), spec.systems)).create()
  custom.send('arrow', 1, 'Light')
  custom.send('rest', 1, 'Ranger')
  assert.equal(custom.read(points), 3)
  assert.equal(run.ir.entities[0].rules.find((r) => r.id === 'rest')!.effects[0].kind, 'set')
  assert.equal(failure(registry().resolve(select), 'plugin.missing').path[0], 'requires')
})

test('Only the nearest contact is judged. A bot may react to a clean refusal, and only committed hits present', () => {
  const rules = expandGame(registryWithAbilities.link(select).features, source)
  const scene = compileDomain(
    domain(
      rules,
      sphere('Light', [0, 0, 7], 1),
      sphere('Tower', [0, 0, 4], 1),
      sweep('fire', 'arrow', { from: [0, 0, 0], to: [0, 0, 10] }),
      sweep('miss', 'arrow', { from: [3, 0, 0], to: [3, 0, 10] }),
      command('lower', 'shield', 'Tower', { up: 0 }),
      command('rest', 'rest', 'Ranger'),
      tone('contact', { frequency: 330, duration: seconds(0.2), gain: 0.1 }),
      flash('contact', { color: '#ffeeaa', duration: seconds(0.1) }),
    ),
  )
  const host = scene.create()
  const before = host.run.snapshot()
  failure(host.act('miss'), 'physics.miss')
  failure(host.act('fire'), 'target.shielded')
  assert.deepEqual(host.run.snapshot(), before)
  const bot = compileBehavior(
    behavior(
      'Ranger',
      onRejection(
        onRejection(perform('fire'), 'target.shielded', perform('lower')),
        'ability.resource',
        perform('rest'),
      ),
    ),
    scene,
  ).connect(host.run)
  const first = value(bot.step())
  assert.equal(first.attempts[0].error?.code, 'target.shielded')
  assert.equal(first.receipt.command, 'lower')
  assert.deepEqual(first.receipt.presentation, [])
  host.run.advanceToTick(1)
  const hit = value(bot.step()).receipt
  assert.equal(hit.contact?.entity, 'Tower')
  assert.equal(hit.contact?.fraction, 0.3)
  assert.deepEqual(
    hit.presentation.map((item) => item.route.kind),
    ['tone', 'flash'],
  )
  assert.equal(host.run.read(ref('Light', 'health')), 7)
  host.run.advanceToTick(250000)
  failure(host.act('fire'), 'ability.cooldown')
  host.run.advanceToTick(250001)
  assert.equal(value(bot.step()).receipt.command, 'rest')
  assert.equal(host.run.nextTick, null)
  host.run.advanceToTick(250002)
  assert.equal(value(bot.step()).receipt.outputs[0].value, 0)
  assert.equal(host.run.read(points), 2)
})

test('The defeated actor cannot strike back and two actions on that actor share their recovery', () => {
  const pierce = { ...arrow, id: 'pierce', cost: 2, damage: 2 }
  const reply = { ...arrow, id: 'retort', actor: 'Tower', damage: 9 }
  const plan = compileGame(
    value(
      gameResult(
        combatant(ranger),
        combatant({ ...tower, energy: 4, shielded: false }),
        strike(arrow),
        strike(pierce),
        strike(reply),
      ),
    ),
  )
  const run = plan.create()
  run.send('arrow', 1, 'Tower')
  failure(run.trySend('pierce', 1, 'Tower'), 'ability.cooldown')
  assert.equal(run.send('retort', 1, 'Ranger')[0].value, 0)
  run.advanceToTick(400000)
  const before = run.snapshot()
  failure(run.trySend('pierce', 1, 'Tower'), 'actor.depleted')
  assert.deepEqual(run.snapshot(), before)
})

test('A duration has to be a positive whole number of simulation ticks. Built-in event names cannot be shadowed', () => {
  for (const cooldown of ['later', '0s', '-3s', '1ns', '36h']) {
    const result = strike({ ...arrow, cooldown })
    const error = failure(result, 'ability.duration')
    assert.equal(error.kind, 'rejection')
    assert.equal(error.phase, 'compile')
    assert.deepEqual(error.path, ['cooldown'])
    assert.deepEqual(failure(gameResult(combatant(ranger), result), 'ability.duration'), error)
  }
  for (const id of ['shield', 'rest'])
    assert.deepEqual(failure(strike({ ...arrow, id }), 'ability.event').path, ['id'])
  assert.ok(strike({ ...arrow, cooldown: '1µs' }).ok)
  assert.ok(strike({ ...arrow, cooldown: '24h' }).ok)
})

for (const format of ['json', 'yaml'] as const)
  test(
    format + ' · ability costs and durations keep their own source location and original value',
    () => {
      const review = reviewer({ registry: registryWithAbilities })
      const doc = (name: string, content: unknown) => ({
        name: name + '.' + format,
        format,
        text: format === 'json' ? JSON.stringify(content, null, 2) : stringify(content),
      })
      function preview(options: typeof arrow, repeat = false) {
        const request = {
          ...doc('range', {
            ...source,
            kind: 'scenario',
            clock: clock(instant('2026-12-20T00:00:00Z')),
            compose: [...sources, { use: 'strike', options }],
            inputs: [
              { at: '0s', event: options.id, entity: 'Light' },
              ...(repeat ? [{ at: '1ms', event: options.id, entity: 'Light' }] : []),
            ],
          }),
          plugins: doc('selection', select),
        }
        const report = review.preview({ ...request, through: 1 })
        if (report.ok) assert.fail('expected failure')
        return {
          ...report,
          token: (n = 0) =>
            request.text
              .slice(report.locations[n].start.offset, report.locations[n].end.offset)
              .replaceAll('"', ''),
        }
      }
      const expensive = preview({ ...arrow, cost: 8 })
      assert.equal(expensive.error.code, 'ability.resource')
      assert.deepEqual(expensive.error.context.details, { available: 5, required: 8 })
      assert.deepEqual(expensive.locations[0].details, expensive.error.context.details)
      assert.deepEqual(expensive.locations[0].source, ['compose', 3, 'options', 'cost'])
      assert.equal(expensive.token(), '8')
      const early = preview(arrow, true)
      assert.equal(early.error.code, 'ability.cooldown')
      assert.deepEqual(early.locations[0].details, { readyAt: 250000, remainingTicks: 249000 })
      assert.equal(early.token(), '250ms')
      const invalid = preview({ ...arrow, cooldown: '1ns' })
      assert.equal(invalid.error.code, 'feature.expand')
      assert.equal(invalid.error.cause?.code, 'ability.duration')
      assert.equal(invalid.token(1), '1ns')
      const missing = preview({ ...arrow, actor: 'Absent' })
      assert.equal(missing.token(), 'Absent')
    },
  )

test('An editor may derive a local shield event without mutating any later authored feature', () => {
  const local = entity('Fork', vitality(3))
  const shield = local.rules[0].trigger
  assert.equal(shield.kind, 'event')
  if (shield.kind !== 'event' || !shield.fields) assert.fail()
  shield.fields[0].id = 'local'
  const fresh = entity('Other', vitality(3))
  const original = fresh.rules[0].trigger
  if (original.kind !== 'event' || !original.fields) assert.fail()
  assert.equal(original.fields[0].id, 'up')
  assert.equal(compileGame(game(fresh)).fieldsFor('shield')![0].id, 'up')
})
