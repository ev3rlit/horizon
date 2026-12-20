import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  above,
  below,
  compileGame,
  component,
  entity,
  game,
  query,
  ref,
  refine,
  spawn,
  despawn,
  values,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'

const Position = component('Position', {
  type: 'struct',
  fields: { x: { type: 'number', unit: 'm', space: 'world', default: 5 } },
})
const Member = component('Member', { type: 'tag' })
const x = ref('Position', ['x'])
const within = { coordinates: [x], center: [0], radius: 5, unit: 'm' as const, space: 'world' }
const orderBy = [{ value: x, direction: 'desc' as const }]
const left = game(entity('Road', Position), entity('Visitor', Member))
const build = [
  'create',
  'query',
  'Nearby',
  '--requires',
  '["Member","Position"]',
  '--within',
  JSON.stringify(within),
  '--order-by',
  JSON.stringify(orderBy),
  '--limit',
  '2',
]
const wanted = query('Nearby', ['Member', 'Position'], { within, orderBy, limit: 2 })
const addition = ['compose', 'game', '-f', 'group.json', '--with', '-']
const recruit = (name: string, position: number) =>
  spawn(entity(name, Member, Position, values(Position, { x: position })))

test('a named spatial query starts empty and follows session membership, stable ties and row limits', async (t) => {
  const { dir, run, session } = await opening(t)
  await writeFile(join(dir, 'group.json'), JSON.stringify(left))
  const typed = (await run(build)).value
  assert.deepEqual(typed, wanted)
  const linked = (await run(addition, 0, typed)).value
  assert.deepEqual(linked, game(left, wanted))
  const sim = compileGame(linked).create()
  let status = (await run(['create', 'session', 'summit', '--stdin'], 0, linked)).value
  const exported = (await run(['export', 'query', 'Nearby', ...session])).value
  assert.deepEqual(exported, wanted)
  assert.deepEqual((await run(['get', 'queries', ...session])).value.items, [wanted])
  const select = async (expected: string[]) => {
    const report = await run([
      'get',
      'entities',
      ...session,
      '--named',
      'Nearby',
      '--select',
      'Position.x',
    ])
    assert.deepEqual(
      report.value.items.map((row: { id: string }) => row.id),
      expected,
    )
    assert.deepEqual(sim.select('Nearby'), expected)
  }
  await select([])
  for (const [ops, expected] of [
    [
      [recruit('D', 4), recruit('C', 5), recruit('A', 6), recruit('B', 5)],
      ['B', 'C'],
    ],
    [[despawn('B')], ['C', 'D']],
  ] as const) {
    assert.ok(sim.edit(...ops).ok)
    status = (
      await run(
        ['apply', 'changes', ...session, '--stdin', '--expected-revision', status.revision],
        0,
        ops,
      )
    ).value
    await select([...expected])
  }
  assert.deepEqual((await run(['export', 'query', 'Nearby', ...session])).value, wanted)
  const unseen = await run(['export', 'query', 'Absent', ...session], 1)
  assert.equal(unseen.error.code, 'query.missing')
})
test('query composition delegates predicate conjunction and role merging to refine', async (t) => {
  const { dir, run } = await opening(t)
  const score = ref('Health', ['current'])
  const source = query('Living', ['Health'], { where: above(score, 0), include: ['Owns'], limit: 4 })
  const extra = query('Injured', ['Health', 'Ready'], {
    where: below(score, 100),
    include: ['Owns', 'wearer'],
    limit: 1,
  })
  const first = await run(
    [
      'create',
      'query',
      'Living',
      '--requires',
      '["Health"]',
      '--predicate',
      '-',
      '--include',
      '["Owns"]',
      '--limit',
      '4',
    ],
    0,
    above(score, 0),
  )
  assert.deepEqual(first.value, source)
  await writeFile(join(dir, 'living.json'), JSON.stringify(source))
  const extend = ['compose', 'query', 'Healing', '-f', 'living.json', '--with', '-']
  const result = (await run(extend, 0, extra)).value
  const { id: _, kind: __, requires, ...options } = extra
  assert.deepEqual(result, refine(source, 'Healing', requires, options))
  assert.deepEqual(result.requires, ['Health', 'Ready'])
  assert.deepEqual(result.include, ['Owns', 'wearer'])
  assert.equal(result.limit, 1)
  assert.deepEqual((await run(extend, 0, { requires, ...options })).value, result)
  assert.deepEqual((await run(extend, 0, {})).value, { ...source, id: 'Healing' })
  const invalid = await run(extend, 1, { limit: -1 })
  assert.equal(invalid.error.code, 'schema.invalid')
  assert.deepEqual(invalid.locations[0].source, ['limit'])
  const missing = await run(['create', 'query', 'Living'], 1)
  assert.equal(missing.error.code, 'schema.invalid')
})

test('empty term lists are neutral and overfull merged requirements remain user diagnostics', async (t) => {
  const { dir, run } = await opening(t)
  const file = join(dir, 'base.json')
  const full = query(
    'Wide',
    Array.from({ length: 128 }, (_, i) => 'Item' + i),
  )
  await writeFile(file, JSON.stringify(full))
  const args = ['compose', 'query', 'Wide', '-f', 'base.json', '--with', '-']
  const tooMany = await run(args, 1, { requires: ['More'] })
  assert.equal(tooMany.error.code, 'schema.invalid')
  assert.deepEqual(tooMany.error.path, ['requires'])
  assert.deepEqual(tooMany.locations[0].source, ['requires'])
  assert.equal(tooMany.locations[0].file, '-')
  assert.deepEqual((await run(args, 0, { requires: [] })).value, full)
  assert.deepEqual((await run(args, 0, { requires: ['Item0'] })).value, full)
  const empty = await run(['create', 'query', 'Empty', '--requires', '[]'], 1)
  assert.equal(empty.error.code, 'schema.invalid')
})
