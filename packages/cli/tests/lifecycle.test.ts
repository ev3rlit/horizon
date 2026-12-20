import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  attach,
  changes,
  compileGame,
  component,
  despawn,
  detach,
  entity,
  game,
  ref,
  restoreGame,
  spawn,
  values,
} from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'
import { opening } from './model-session.js'
import { root } from './process.js'
import { pin } from './sessions.js'

const add = ['spawn', 'entity', '--stdin']
const power = component('Stats', {
  type: 'struct',
  fields: {
    power: { type: 'integer', default: 10 },
    title: { type: 'string', default: 'rookie' },
  },
})
const veteran = entity('Veteran', power, values(power, { power: 25, title: 'captain' }))
const ana = entity('Ana', veteran, values(power, { power: 30 }))
const takeOff = ['detach', 'component', 'Ana.Stats']
const putOn = ['attach', 'component', 'Stats', '--to', 'entity/Ana']

test('recipes use the public change list and request filesystem access only to read declarations', async () => {
  const bea = entity('Bea', veteran)
  assert.deepEqual(await fragment(add, { '-': [ana, bea] }), changes(spawn(ana), spawn(bea)))
  assert.deepEqual(await fragment(['despawn', 'entity', 'Ana']), changes(despawn('Ana')))
  assert.deepEqual(await fragment(takeOff), changes(detach('Ana', 'Stats')))
  assert.deepEqual(await fragment(putOn), changes(attach('Ana', { kind: 'data', id: 'Stats' })))
  assert.deepEqual(
    await fragment([...putOn, '-f', 'stats.json'], { 'stats.json': power }),
    changes(attach('Ana', power)),
  )
  const denied = await invokeFragment([...putOn, '--stdin'])
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'permission.denied')
})

test('the exported placement can replace the same ID without reviving its handle or retaining live damage', async (t) => {
  const { dir, run, session, content } = await opening(t)
  const doc = await readFile(
    join(root, 'docs/features/entity-modeling-language/examples/character/encounter.game.json'),
    'utf8',
  )
  await writeFile(join(dir, 'battle.json'), doc)
  const rowan = (await run(['export', 'entity', 'Rowan', '-f', 'battle.json'])).value
  const start = (await run(['create', 'session', 'summit', '-f', 'battle.json'])).value
  const hit = (
    await run([
      'send',
      'event',
      'hit',
      ...session,
      ...pin(start.revision),
      '--entity',
      'Rowan',
      '--value',
      '{"amount":20}',
    ])
  ).value
  const before = await content()
  const expected = restoreGame(JSON.parse(before).checkpoint)
  t.after(() => expected.dispose())
  const old = expected.handle('Rowan')
  const health = ref('Rowan', 'Health', 'current')
  assert.equal(expected.value(health), 100)
  const birth = (await run(add, 0, rowan)).value
  const death = (await run(['despawn', 'entity', 'Rowan'])).value
  await writeFile(join(dir, 'death.json'), JSON.stringify(death))
  const replaced = (await run(['compose', 'changes', '-f', 'death.json', '--with', '-'], 0, birth)).value
  assert.deepEqual(replaced, changes(despawn('Rowan'), spawn(rowan)))
  const apply = ['apply', 'changes', ...session, '--stdin', ...pin(hit.revision)]
  const failure = expected.edit(birth)
  assert.equal(failure.ok, false)
  assert.deepEqual((await run(apply, 1, birth)).error, failure.error)
  const preview = (await run(['plan', 'changes', ...session, '--stdin'], 0, replaced)).value
  assert.equal(await content(), before)
  assert.equal(expected.edit(replaced).ok, true)
  const done = (await run(apply, 0, replaced)).value
  assert.deepEqual(done, { ...preview, applied: true })
  const actual = restoreGame(JSON.parse(await content()).checkpoint)
  t.after(() => actual.dispose())
  assert.equal(actual.alive(old), false)
  assert.equal(actual.alive(actual.handle('Rowan')), true)
  assert.deepEqual(actual.handle('Rowan'), expected.handle('Rowan'))
  assert.deepEqual(actual.ir, expected.ir)
  assert.equal(actual.value(health), 120)
  assert.equal(actual.value(ref('Mira', 'Health', 'current')), 150)
  const events = (await run(['watch', 'events', ...session, '--filter', 'entity.*'])).value.events
  assert.deepEqual(
    events.map((item: { event: string }) => item.event),
    ['entity.despawn', 'entity.spawn'],
  )
})

test('detaching an inherited component and adding its type starts a fresh instance with schema defaults', async (t) => {
  const { dir, run, session, content } = await opening(t)
  const original = game(entity('Bea', veteran))
  const expected = compileGame(original).create()
  t.after(() => expected.dispose())
  await writeFile(join(dir, 'squad.json'), JSON.stringify(original))
  const first = (await run(['create', 'session', 'summit', '-f', 'squad.json'])).value
  const ops = [...(await run(add, 0, ana)).value, ...(await run(takeOff)).value]
  assert.equal(expected.edit(ops).ok, true)
  const middle = (await run(['apply', 'changes', ...session, ...pin(first.revision), '--stdin'], 0, ops))
    .value
  const detached = restoreGame(JSON.parse(await content()).checkpoint)
  t.after(() => detached.dispose())
  assert.deepEqual(detached.query('Stats'), ['Bea'])
  assert.deepEqual(detached.ir, expected.ir)
  const fix = (await run(putOn)).value
  assert.equal(expected.edit(fix).ok, true)
  await run(['apply', 'changes', ...session, ...pin(middle.revision), '--stdin'], 0, fix)
  const actual = restoreGame(JSON.parse(await content()).checkpoint)
  t.after(() => actual.dispose())
  assert.deepEqual(actual.ir, expected.ir)
  assert.equal(actual.value(ref('Ana', 'Stats', 'power')), 10)
  assert.equal(actual.value(ref('Ana', 'Stats', 'title')), 'rookie')
  assert.equal(actual.value(ref('Bea', 'Stats', 'power')), 25)
  assert.deepEqual(compileGame(actual.ir).sourceOf(ref('Ana', 'Stats', 'title'))?.bases, ['Ana'])
})

test('missing fields are checked on placement and a bad attachment cannot publish prior operations', async (t) => {
  const { dir, run, session, content } = await opening(t)
  const original = game(entity('Camp'))
  const expected = compileGame(original).create()
  t.after(() => expected.dispose())
  const name = component('Named', { type: 'string', minLength: 2 })
  const citizen = entity('Citizen', name)
  await writeFile(join(dir, 'camp.json'), JSON.stringify(original))
  const first = (await run(['create', 'session', 'summit', '-f', 'camp.json'])).value
  const before = await content()
  const apply = ['apply', 'changes', ...session, ...pin(first.revision), '--stdin']
  const incomplete = (await run(add, 0, citizen)).value
  const valid = (await run(add, 0, entity('Guide', citizen, values(name, 'Ari')))).value
  const bad = (await run(['attach', 'component', 'Named', '--to', 'Camp', '--stdin'], 0, name)).value
  for (const batch of [incomplete, [...valid, ...bad]]) {
    const failure = expected.edit(batch)
    assert.equal(failure.ok, false)
    const rejected = await run(apply, 1, batch)
    assert.deepEqual(rejected.error, failure.error)
    assert.equal(rejected.observed.applied, false)
    assert.equal(await content(), before)
  }
  const done = (await run(apply, 0, valid)).value
  assert.equal(done.applied, true)
  const actual = restoreGame(JSON.parse(await content()).checkpoint)
  t.after(() => actual.dispose())
  assert.deepEqual(actual.query('Named'), ['Guide'])
  assert.equal(actual.value(ref('Guide', 'Named')), 'Ari')
})

test('attachment validates both the declared name and the target before emitting an edit', async (t) => {
  const { run, dir } = await opening(t)
  await writeFile(join(dir, 'stats.json'), JSON.stringify(power))
  const completed = await run(['complete', '--', 'attach', 'component', '-f', 'stats.json', 'St'])
  assert.deepEqual(completed.value, ['Stats'])
  const mismatch = await run([...putOn, '--stdin'], 1, component('Rank', 2))
  assert.equal(mismatch.error.code, 'component.identity')
  assert.deepEqual(mismatch.error.path, ['id'])
  for (const to of ['entity/', 'team/Ana', 'Ana.Stats', 'entity/Ana.Stamina']) {
    const bad = await run(['attach', 'component', 'Stats', '--to', to], 1)
    assert.deepEqual(bad.error.path, ['arguments', 'to'])
  }
})
