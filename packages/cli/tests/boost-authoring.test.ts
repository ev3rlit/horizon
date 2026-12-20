import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  boost,
  cancel,
  compileGame,
  component,
  dispel,
  effect,
  entity,
  event,
  game,
  gameSchema,
  ownedBy,
  payload,
  ref,
  refresh,
  related,
  replace,
  seconds,
  stack,
  when,
  type EffectChange,
} from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'
import { project } from './sessions.js'
import { cli } from './process.js'

const speed = ref('Cart', 'speed')
const create = ['create', 'boost', 'Cart.speed', '--duration', '3s']
const combine = ['compose', 'boost', 'mud', '--stdin']
const strip = ['create', 'effect']
const action = gameSchema.shape.entities.element.shape.rules.element.shape.effects.element
const json = JSON.stringify

test('one wheel can cancel its layer without removing the other, and a wash dispels the entire stack', async (t) => {
  const base = await fragment([...create, '--expression', '-'], { '-': payload() })
  assert.deepEqual(base, boost(speed, payload(), seconds(3)))
  const mud = await fragment([...combine, '--mode', 'stack', '--limit', '2', '--owner', 'source'], {
    '-': base,
  })
  assert.deepEqual(mud, effect('mud', boost(speed, payload(), seconds(3)), stack(2), ownedBy('source')))
  const remove = await fragment([...strip, 'cancel', 'Cart.speed', '--group', 'mud'])
  const clean = await fragment([...strip, 'dispel', 'speed', '--group', 'mud'])
  assert.deepEqual(remove, cancel(speed, 'mud'))
  assert.deepEqual(clean, dispel('speed', 'mud'))
  const wheel = (name: string) =>
    entity(name, when(event('track'), action.parse(mud)), when(event('remove'), action.parse(remove)))
  const source = game(
    entity('Cart', component('speed', 10), when(event('wash'), action.parse(clean))),
    wheel('Left'),
    wheel('Right'),
  )
  const inputs = [
    { at: 0, event: 'track', entity: 'Left', value: -1 },
    { at: 0.1, event: 'track', entity: 'Right', value: -3 },
    { at: 0.2, event: 'track', entity: 'Left', value: -2 },
    { at: 0.3, event: 'remove', entity: 'Left', value: 1 },
    { at: 0.4, event: 'wash', entity: 'Cart', value: 1 },
  ]
  const { call, dir } = await project(t)
  await writeFile(join(dir, 'cart.yaml'), stringify(source, { aliasDuplicateObjects: false }))
  await writeFile(join(dir, 'mud.json'), json(inputs))
  const play = ['-f', 'cart.yaml', '--replay', 'mud.json']
  const log: EffectChange[] = []
  const run = compileGame(source).create({ seed: 0, inputs, onEffect: (x) => log.push(x) })
  try {
    run.advanceToTick(200000)
    const saved = call(['create', 'snapshot', ...play, '--at', '200ms']).value
    assert.deepEqual(saved, run.snapshot())
    assert.equal(run.read(speed), 5)
    const mark = log.length
    for (const [t, value] of [
      [300000, 7],
      [400000, 10],
    ] as const) {
      run.advanceToTick(t)
      const result: { state: ReturnType<typeof run.inspect>; effects: EffectChange[] } = call(
        ['inspect', 'snapshot', '--tick', String(t), '--stdin', '--trace'],
        0,
        json(saved),
      ).value
      assert.deepEqual(result.state, run.inspect())
      assert.deepEqual(result.effects, log.slice(mark))
      assert.equal(run.read(speed), value)
    }
    assert.deepEqual(
      log.map((x) => [x.kind, x.amount]),
      [
        ['apply', -1],
        ['apply', -3],
        ['evict', -1],
        ['apply', -2],
        ['cancel', -2],
        ['dispel', -3],
      ],
    )
    const replay = call(['simulate', 'game', ...play, '--at', '400ms', '--trace']).value
    assert.deepEqual(replay.effects, log)
  } finally {
    run.dispose()
  }
})

test('policy composition changes selected parts while refresh, replacement and a pulse keep core timing', async () => {
  const base = await fragment([...create, '--expression', '-'], { '-': payload() })
  const oil = await fragment(
    ['compose', 'boost', 'oil', '--stdin', '--mode', 'refresh', '--owner', 'target'],
    { '-': base },
  )
  const tug = await fragment(['compose', 'boost', 'tug', '--stdin', '--mode', 'replace'], { '-': oil })
  assert.deepEqual(oil, effect('oil', boost(speed, payload(), seconds(3)), refresh(), ownedBy('target')))
  assert.deepEqual(tug, effect('tug', boost(speed, payload(), seconds(3)), replace(), ownedBy('target')))
  const named = await fragment([...combine], { '-': base })
  assert.deepEqual(named, effect('mud', boost(speed, payload(), seconds(3))))
  const pulse = await fragment([
    'create',
    'boost',
    'speed',
    '--curve',
    'pulse',
    '--duration',
    '1s',
    '--value',
    '4',
  ])
  assert.deepEqual(pulse, boost('speed', 4, seconds(1), 'pulse'))
  const source = game(
    entity(
      'Cart',
      component('speed', 10),
      when(event('oil'), action.parse(oil)),
      when(event('tow'), action.parse(tug)),
      when(event('launch'), action.parse(pulse)),
    ),
  )
  const run = compileGame(source).create()
  try {
    run.send('oil', 3)
    run.send('tow', 1)
    run.send('launch')
    assert.equal(run.read(speed), 14)
    run.advanceTo(0.5)
    assert.equal(run.read(speed), 18)
    run.send('oil', 8)
    run.send('tow', 5)
    assert.equal(run.read(speed), 22)
    run.advanceTo(3)
    assert.equal(run.read(speed), 18)
    run.advanceTo(3.5)
    assert.equal(run.read(speed), 10)
    assert.deepEqual(run.inspect().boosts, [])
  } finally {
    run.dispose()
  }
  const relatedTarget = await fragment([
    'create',
    'boost',
    'speed',
    '--via',
    'cart',
    '--value',
    '0',
    '--duration',
    '1ms',
  ])
  assert.deepEqual(relatedTarget, boost(related('cart', 'speed'), 0, seconds(0.001)))
  assert.deepEqual(
    await fragment([...strip, 'dispel', 'speed', '--via', 'cart', '--group', 'mud']),
    dispel(related('cart', 'speed'), 'mud'),
  )
})

test('the input type, group policy and operand alternatives are checked before linking', async () => {
  for (const [args, code] of [
    [create, 'input.required'],
    [[...create, '--value', '2', '--expression', 'missing.json'], 'input.conflict'],
    [['create', 'boost', 'speed', '--duration', '1m/s', '--value', '2'], 'time.invalid'],
    [['create', 'boost', 'speed', '--duration', '0.5ms', '--value', '1'], 'schema.invalid'],
    [[...combine, '--mode', 'stack'], 'input.required'],
    [[...combine, '--mode', 'refresh', '--limit', '2'], 'input.conflict'],
    [[...combine, '--mode', 'stack', '--limit', '16385'], 'schema.invalid'],
    [[...strip, 'dispel', 'speed'], 'input.required'],
    [[...strip, 'cancel', 'speed', '--value', '0'], 'input.required'],
    [[...strip, 'cancel', 'speed', '--group', 'mud', '--value', '0'], 'input.conflict'],
    [[...strip, 'increment', 'speed', '--group', 'mud'], 'input.conflict'],
  ] as const)
    assert.equal(cli([...args], 1, '{').error.code, code, args.join(' '))
  const short = await invokeFragment(['create', 'boost', 'speed', '--duration', '0.5ms', '--value', '1'])
  assert.ok(!short.ok)
  assert.deepEqual(short.error.path, ['arguments', 'duration'])
  const invalid = await invokeFragment(combine, { '-': cancel('speed', 'mud') })
  assert.ok(!invalid.ok)
  assert.equal(invalid.locations?.[0].file, '-')
  const denied = await invokeFragment([...create, '--expression', 'missing.yaml'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const base = await fragment([...create, '--value', '1'])
  const variants = await Promise.all(
    ['replace', 'refresh'].map((mode) => fragment([...combine, '--mode', mode], { '-': base })),
  )
  const source = game(
    entity(
      'Cart',
      component('speed', 10),
      when(
        event('go'),
        variants.map((x) => action.parse(x)),
      ),
    ),
  )
  const rejected = cli(['compile', 'game', '--stdin'], 1, json(source))
  assert.equal(rejected.error.code, 'effect.conflict')
  assert.ok(rejected.locations[0].source.includes('effects'))
})
