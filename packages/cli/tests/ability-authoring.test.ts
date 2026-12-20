import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  component,
  compileGame,
  deadline,
  duration,
  emit,
  entity,
  errorDetails,
  event,
  game,
  gameSchema,
  gameTick,
  payload,
  ref,
  related,
  seconds,
  targeted,
  wait,
  when,
} from '../../../src/engine/composition/index.js'
import { ability, cooldown, damage, spend } from '../../../src/engine/gameplay/index.js'
import { fragment, invokeFragment } from './fragments.js'
import { cli, processRun } from './process.js'
import { project, pin } from './sessions.js'
const create = ['create', 'effect']
const compose = ['compose', 'effect', 'ability', '-f', 'first.json', '--with', '-']
const json = JSON.stringify
const action = gameSchema.shape.entities.element.shape.rules.element.shape.effects.element
const energy = ref('Ranger', 'energy')
const next = ref('Ranger', 'readyAt')
const health = ref('health')
const shot = (steps: unknown) =>
  game(
    entity(
      'Ranger',
      component('energy', 9),
      component('readyAt', 0),
      when(deadline(next), emit('ready', gameTick())),
    ),
    ...['North', 'South'].map((id, i) =>
      entity(
        id,
        component('health', i === 0 ? 4 : 10),
        when(targeted(event('arrow')), action.parse(steps)),
      ),
    ),
  )
async function build() {
  const delay = await fragment([...create, 'cooldown', 'Ranger.readyAt', '--duration', '250ms'])
  const pay = await fragment([...create, 'spend', 'Ranger.energy', '--value', '3'])
  const hit = await fragment([...create, 'damage', 'health', '--expression', '-'], { '-': 6 })
  const signal = await fragment([...create, 'emit', 'contact', '--expression', '-'], { '-': health })
  const result = await fragment(compose, { 'first.json': [delay, pay], '-': [hit, signal] })
  assert.deepEqual(
    result,
    ability(
      cooldown(next, duration('250ms')),
      spend(energy, 3),
      damage(health, 6),
      emit('contact', health),
    ),
  )
  return result
}
test('a rejected last step leaves no new deadline, bill or output and a same-tick retry reaches a different target', async (t) => {
  const { call, session, content } = await project(t)
  const source = shot(await build())
  const run = compileGame(source).create()
  let saved = call(
    ['create', 'session', 'summit', '--stdin'],
    0,
    stringify(source, { aliasDuplicateObjects: false }),
  ).value
  function step(tick: number) {
    run.advanceToTick(tick)
    saved = call(['step', 'session', 'summit', '--tick', String(tick), ...pin(saved.revision)]).value
    assert.deepEqual(saved.state, run.inspect())
  }
  async function send(target: string, expected?: [string, Record<string, number>]) {
    const before = await content()
    const direct = run.trySend('arrow', 1, target)
    const reply = call(
      ['send', 'event', 'arrow', ...session, '--entity', target, '--value', '1', ...pin(saved.revision)],
      expected ? 1 : 0,
    )
    if (expected) {
      assert.ok(!direct.ok)
      assert.equal(direct.error.code, expected[0])
      assert.deepEqual(errorDetails(direct.error), expected[1])
      assert.equal(direct.error.context.committed, false)
      assert.deepEqual(reply.error, direct.error)
      assert.equal(reply.observed.applied, false)
      assert.equal(await content(), before)
    } else {
      assert.ok(direct.ok)
      saved = reply.value
      assert.deepEqual(saved.state, run.inspect())
    }
  }
  try {
    await send('North')
    assert.equal(run.read(ref('North', 'health')), 0)
    step(249999)
    await send('South', ['ability.cooldown', { readyAt: 250000, remainingTicks: 1 }])
    step(250000)
    await send('North', ['target.depleted', { health: 0 }])
    assert.equal(run.read(next), 250000)
    assert.equal(run.read(energy), 6)
    await send('South')
    assert.equal(run.read(energy), 3)
    assert.equal(run.read(ref('South', 'health')), 4)
    step(500000)
    await send('South')
    step(750000)
    await send('North', ['ability.resource', { available: 0, required: 3 }])
    assert.equal(run.read(next), 750000)
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, run.snapshot())
  } finally {
    run.dispose()
  }
})

test('ability steps use the public gameplay declarations and never guess a local owner', async () => {
  const price = payload('cost')
  assert.deepEqual(
    await fragment([...create, 'spend', 'energy', '--via', 'archer', '--expression', '-'], {
      '-': price,
    }),
    spend(related('archer', 'energy'), price),
  )
  assert.deepEqual(
    await fragment([...create, 'damage', 'North.health', '--value', '0']),
    damage(ref('North', 'health'), 0),
  )
  const raw = processRun([
    ...create,
    'cooldown',
    'due',
    '--via',
    'archer',
    '--duration',
    '1us',
    '--pass-through',
  ])
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), cooldown(related('archer', 'due'), duration('1us')))
  const direct = await build()
  const again = await fragment(compose, { 'first.json': direct, '-': emit('cost', 3) })
  assert.deepEqual(again, ability(action.parse(direct), emit('cost', 3)))
  const denied = await invokeFragment([...create, 'damage', 'health', '--expression', 'cost.json'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
})

test('a zero or negative cost, damage or sub-tick delay fails at use without mutating earlier steps', async () => {
  const bill = await fragment([...create, 'spend', 'Ranger.energy', '--value', '2'])
  for (const [tail, code, details] of [
    [['spend', 'Ranger.energy', '--value', '-2'], 'ability.cost', { required: -2 }],
    [['damage', 'health', '--value', '0'], 'ability.damage', { damage: 0 }],
    [
      ['cooldown', 'Ranger.readyAt', '--duration', '0.0000001'],
      'ability.duration',
      { seconds: 0.0000001 },
    ],
  ] as const) {
    const item = await fragment([...create, ...tail])
    const use = await fragment(compose, { 'first.json': bill, '-': item })
    const run = compileGame(shot(use)).create()
    try {
      const before = run.inspect()
      const result = run.trySend('arrow', 1, 'North')
      assert.ok(!result.ok)
      assert.equal(result.error.code, code)
      assert.deepEqual(errorDetails(result.error), details)
      assert.deepEqual(run.inspect(), before)
    } finally {
      run.dispose()
    }
  }
})

test('invalid durations, unsupported atomic actions and a full sequence are attributed to the right input', async () => {
  const cooldown = [...create, 'cooldown', 'due']
  for (const [args, code] of [
    [cooldown, 'input.required'],
    [[...cooldown, '--duration', '5m/s'], 'time.invalid'],
    [[...cooldown, '--value', '1', '--duration', '1s'], 'input.conflict'],
    [[...create, 'damage', 'health', '--duration', '1s'], 'input.conflict'],
    [[...create, 'spend', 'fuel', '--value', '1', '--expression', 'bad.txt'], 'input.conflict'],
    [[...create, 'damage', 'North.health', '--via', 'friend', '--value', '1'], 'input.conflict'],
  ] as const)
    assert.equal(cli([...args], 1).error.code, code, args.join(' '))
  const many = Array(64).fill(emit('mark', 0))
  const overflow = await invokeFragment(compose, { 'first.json': many, '-': emit('extra', 0) })
  assert.ok(!overflow.ok)
  assert.equal(overflow.error.code, 'schema.invalid')
  assert.equal(overflow.locations?.[0].file, '-')
  assert.deepEqual(overflow.locations?.[0].source, [])
  const grouped = await fragment(compose, { 'first.json': emit('start', 1), '-': wait(seconds(1)) })
  const invalid = cli(['compile', 'game', '--stdin'], 1, json(shot(grouped)))
  assert.equal(invalid.error.code, 'atomic.unsupported')
  assert.deepEqual(invalid.locations[0].source.slice(-4), ['effects', 0, 'effects', 1])
})
