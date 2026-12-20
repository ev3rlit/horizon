import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  atRevision,
  changes,
  compileGame,
  connect,
  disconnect,
  entity,
  game,
  relation,
  relationType,
  requireLink,
  updateLink,
} from '../../../src/engine/composition/index.js'
import { fragment } from './fragments.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'

const owns = relationType('Owns', [], [], {
  inverse: 'owner',
  owned: true,
  incoming: { max: 1 },
  fields: {
    slot: { type: 'integer', min: 1, max: 4 },
    binding: { type: 'string', immutable: true, default: 'shared' },
  },
  unique: [['source', 'slot']],
})
const first = relation(owns, 'Sword', { slot: 1 })
const original = game(
  owns,
  entity('A', first, relation(owns, 'Shield', { slot: 2 })),
  entity('B'),
  entity('Sword'),
  entity('Shield'),
)
const remove = ['disconnect', 'relation', 'Owns', '--from', 'A']
const carry = ['connect', 'relation', 'Owns', '--from', 'B', '--to', 'Sword']
const patch = ['patch', 'relation', 'Owns', '--from', 'B', '--to', 'Sword', '--fields']
const flags = (slot: number) => ['--fields', JSON.stringify({ slot })]

test('a relation recipe only returns engine changes and accepts forward names and typed fields', async () => {
  assert.deepEqual(
    await fragment([...remove, '--to', 'Sword']),
    changes(disconnect('A', 'Owns', 'Sword')),
  )
  assert.deepEqual(
    await fragment([...remove, '--if-present']),
    changes(disconnect('A', 'Owns', undefined, true)),
  )
  assert.deepEqual(await fragment(carry), changes(connect('B', relation('Owns', 'Sword'))))
  assert.deepEqual(await fragment([...carry, ...flags(1)]), changes(connect('B', first)))
  assert.deepEqual(
    await fragment([...patch, '{"slot":4}']),
    changes(updateLink('B', 'Owns', 'Sword', { slot: 4 })),
  )
})

test('transfer, patch and read the new owner at one revision without publishing a partial change', async (t) => {
  const { run, session, content, dir } = await opening(t)
  const simulation = compileGame(original).create()
  t.after(() => simulation.dispose())
  await writeFile(join(dir, 'inventory.json'), JSON.stringify(original))
  const start = (await run(['create', 'session', 'summit', '-f', 'inventory.json'])).value
  const before = await content()
  const apply = ['apply', 'changes', ...session, '--stdin', ...pin(start.revision)]
  const guard = (
    await run([
      'create',
      'change',
      '--require-link',
      'owner',
      '--from',
      'Sword',
      '--to',
      'A',
      '--at-revision',
      String(start.structureRevision),
    ])
  ).value
  const detach = (await run([...remove, '--to', 'Sword'])).value
  const attach = (await run([...carry, ...flags(1)])).value
  const modify = (await run([...patch, '{"slot":3}'])).value
  const transfer = [...guard, ...detach, ...attach]
  const accepted = [...transfer, ...modify]
  assert.deepEqual(
    accepted,
    changes(
      atRevision(start.structureRevision),
      requireLink('Sword', 'owner', 'A'),
      disconnect('A', 'Owns', 'Sword'),
      connect('B', first),
      updateLink('B', 'Owns', 'Sword', { slot: 3 }),
    ),
  )
  for (const [bad, code] of [
    [(await run(remove)).value, 'ecs.ambiguous'],
    [attach, 'relation.owned'],
    [[...transfer, ...(await run([...patch, '{"binding":"personal"}'])).value], 'ecs.immutable'],
  ] as const) {
    const expected = simulation.edit(bad)
    assert.equal(expected.ok, false)
    const failure = await run(apply, 1, bad)
    assert.equal(failure.error.code, code)
    assert.deepEqual(failure.error, expected.error)
    assert.equal(failure.observed.applied, false)
    assert.equal(await content(), before)
  }
  const preview = (await run(['plan', 'changes', ...session, '--stdin'], 0, accepted)).value
  assert.equal(await content(), before)
  assert.equal(simulation.edit(accepted).ok, true)
  const done = (await run(apply, 0, accepted)).value
  assert.deepEqual(done, { ...preview, applied: true })
  const saved = await content()
  const current = (await run(['get', 'relations', '--from', 'B', ...session])).value
  assert.deepEqual(current.items, simulation.relations('Sword', 'owner'))
  assert.deepEqual(current.items[0].fields, { slot: 3, binding: 'shared' })
  assert.equal(current.session.revision, done.revision)
  assert.equal((await run(apply, 1, accepted)).error.code, 'revision.conflict')
  assert.equal(await content(), saved)
})

test('a disconnect can opt out of missing matches but still rejects an ambiguous source', async (t) => {
  const { run, session, dir, content } = await opening(t)
  await writeFile(join(dir, 'inventory.json'), JSON.stringify(original))
  await run(['create', 'session', 'summit', '-f', 'inventory.json'])
  const before = await content()
  const plan = ['plan', 'changes', ...session, '--stdin']
  for (const [op, code] of [
    [[...remove, '--if-present'], 'ecs.ambiguous'],
    [[...remove, '--to', 'B'], 'ecs.missing'],
  ] as const) {
    const change = (await run([...op])).value
    assert.equal((await run(plan, 1, change)).error.code, code)
  }
  const change = (await run([...remove, '--to', 'B', '--if-present'])).value
  assert.equal((await run(plan, 0, change)).value.applied, false)
  assert.equal(await content(), before)
})
