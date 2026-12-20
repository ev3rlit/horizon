import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  at,
  boost,
  compileGame,
  component,
  despawn,
  effect,
  entity,
  game,
  ownedBy,
  ref,
  reject,
  rule,
  seconds,
  stack,
  when,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli } from './process.js'
import { project } from './sessions.js'

const speed = ref('Cart', 'speed')
const track = (id: string, n: number) =>
  entity(
    id,
    rule('track', when(at(seconds(0)), effect('mud', boost(speed, n, seconds(0.25)), stack(2)))),
  )
const course = game(
  entity(
    'Cart',
    component('speed', 10),
    component('heat', 0),
    when(at(seconds(0.1)), boost('heat', 6, seconds(0.4), 'pulse')),
  ),
  track('Left', -1),
  track('Right', -3),
  entity('Crew', when(at(seconds(0)), effect('oil', boost(speed, 2, seconds(1)), ownedBy('target')))),
)
const get = ['get', 'boosts']
const json = JSON.stringify

test('a boost page preserves core ordering, target and owner filters and exclusive expiry in microseconds', async () => {
  const plan = compileGame(course)
  const run = plan.create({ seed: 0 })
  const registry = createRegistry()
  const query = async (tick: number, ...args: string[]) => {
    const command = parseArgv(
      [...get, '--stdin', '--tick', String(tick), ...args],
      registry,
      'boost',
    ).command
    const response = await execute(
      command,
      {
        project: '.',
        permissions: ['read', 'filesystem', 'execute'],
        stdin: async () => json(course),
        read: async () => assert.fail(),
      },
      registry,
    )
    assert.ok(response.ok, json(response))
    return response.value
  }
  try {
    for (const tick of [0, 100000, 249999, 250000, 499999, 500000, 999999, 1000000]) {
      run.advanceToTick(tick)
      const { boosts: items, time } = run.inspect()
      assert.deepEqual(await query(tick), { tick, time, matched: items.length, items })
      if (tick !== 249999) continue
      assert.equal(items.length, 4)
      const current = async (filters: string[], kept: typeof items, matched = kept.length) =>
        assert.deepEqual(
          await query(tick, ...filters),
          { tick, time, matched, items: kept },
          filters.join(' '),
        )
      await current(
        ['--source', 'Crew', '--owner', 'Cart'],
        items.filter((x) => x.id === 'oil'),
      )
      await current(['--owner', 'Crew'], [])
      await current(['--entity', 'Cart'], items)
      await current(
        ['--target', 'Cart.heat'],
        items.filter((x) => x.pulse),
      )
      await current(
        ['--target', 'Cart.speed', '--group', 'mud', '--limit', '1', '--offset', '1'],
        items.filter((x) => x.id === 'mud').slice(1),
        2,
      )
      await current(['--offset', '7'], [], 4)
    }
  } finally {
    run.dispose()
  }
})

test('an earlier failure keeps only the requested boost page at the stopped frame', () => {
  const blocked = game(
    entity(
      'Cart',
      component('speed', 10),
      when(at(seconds(0)), boost('speed', -1, seconds(1)), boost('speed', -3, seconds(1))),
      when(at(seconds(0.1)), reject('gate.closed')),
    ),
  )
  const result = cli(
    [...get, '--limit', '1', '--offset', '1', '--stdin', '--at', '1s'],
    1,
    json(blocked),
  )
  assert.equal(result.error.code, 'gate.closed')
  const page = result.observed.boosts
  assert.equal(page.tick, 100000)
  assert.equal(page.matched, 2)
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0].amount, -3)
  assert.ok(!('reading' in result.observed))
})

test('source remains searchable after a target-owned boost outlives its creator', () => {
  const run = compileGame(course).create({ seed: 0 })
  try {
    run.advanceTo(0.2)
    assert.ok(run.edit(despawn('Crew')).ok)
    const saved = json(run.snapshot())
    const result = cli([...get, '--stdin', '--source', 'Crew', '--read-only'], 0, saved).value
    assert.equal(result.matched, 1)
    assert.equal(result.items[0].owner, 'Cart')
    assert.equal(result.items[0].source, 'Crew')
    assert.deepEqual(
      result.items,
      run.inspect().boosts.filter((x) => x.id === 'oil'),
    )
  } finally {
    run.dispose()
  }
})

test('saved sessions and snapshots report the same layers as entity inspection without writing', async (t) => {
  const { call, dir, session, content } = await project(t)
  await writeFile(join(dir, 'cart.yaml'), stringify(course, { aliasDuplicateObjects: false }))
  const original = ['-f', 'cart.yaml', '--tick', '249999']
  const opened = call(['create', 'session', 'summit', ...original]).value
  const before = await content()
  const list = call([...get, ...session, '--read-only']).value
  assert.equal(list.session.revision, opened.revision)
  assert.deepEqual(list.items, opened.state.boosts)
  assert.equal(list.tick, 249999)
  const entity = call(['inspect', 'entity', 'Cart', ...session]).value
  assert.deepEqual(list.items, entity.status.boosts)
  const saved = call(['export', 'snapshot', ...session]).value
  assert.deepEqual(call([...get, '--stdin'], 0, json(saved)).value.items, list.items)
  assert.equal(
    call([...get, '--stdin', '--tick', '250000', '--group', 'mud'], 0, json(saved)).value.matched,
    0,
  )
  assert.equal(call([...get, ...session, '--at', '0s'], 1).error.code, 'context.session')
  assert.equal(call([...get, ...original, '--target', 'Cart.brake'], 1).error.code, 'component.missing')
  assert.equal(call([...get, ...original, '--entity', 'Missing'], 1).error.code, 'entity.missing')
  assert.equal(
    call([...get, ...original, '--target', 'Cart.speed', '--entity', 'Cart'], 1).error.code,
    'input.conflict',
  )
  assert.equal(await content(), before)
})
