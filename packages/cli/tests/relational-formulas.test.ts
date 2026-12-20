import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import {
  above,
  changes,
  compileGame,
  compileGameResult,
  component,
  connect,
  count,
  derive,
  disconnect,
  entity,
  game,
  relation,
  relationType,
  ref,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'
import { pin } from './sessions.js'

const role = relationType('Contains', ['Storage'], [], {
  inverse: 'inventory',
  owned: true,
  fields: { slot: { type: 'integer', min: 1, max: 4, default: 1 } },
})
const formula = ['create', 'formula', 'count']
const held = relation(role, 'Sword')

test('count forms local, inverse and explicitly scoped filters and follows a transfer', async (t) => {
  const { run, dir, session, content } = await opening(t)
  const used = (await run([...formula, 'Contains'])).value
  const owner = (await run([...formula, 'inventory'])).value
  const occupied = (await run([...formula, 'Contains', '--entity', 'A', '--where', '{"slot":1}'])).value
  assert.deepEqual(used, count(role))
  assert.deepEqual(owner, count('inventory'))
  assert.deepEqual(occupied, count(role, { entity: 'A', where: { slot: 1 } }))
  const storage = component('Storage', {
    type: 'struct',
    fields: { usedSlots: { type: 'integer', computed: used } },
  })
  const source = game(
    role,
    entity('A', storage, held),
    entity('B', storage),
    entity('Sword', derive('Owners', owner)),
    entity('Board', derive('FirstSlot', occupied)),
  )
  const direct = compileGame(source).create()
  t.after(() => direct.dispose())
  await writeFile(join(dir, 'inventory.json'), JSON.stringify(source))
  const start = (await run(['create', 'session', 'summit', '-f', 'inventory.json'])).value
  async function slots() {
    const values = []
    for (const [id, field] of [
      ['A', 'Storage.usedSlots'],
      ['B', 'Storage.usedSlots'],
      ['Sword', 'Owners'],
      ['Board', 'FirstSlot'],
    ]) {
      const state = (await run(['inspect', 'entity', id, ...session])).value.status.values
      const [column, ...rest] = field.split('.')
      assert.equal(state[field], direct.read(ref(id, column, ...rest)))
      values.push(state[field])
    }
    const saved = await content()
    const checkpoint = (await run(['export', 'snapshot', ...session])).value
    await writeFile(join(dir, 'state.json'), JSON.stringify(checkpoint))
    for (const from of [session, ['-f', 'state.json']]) {
      for (const [kind, observation, expected] of [
        ['formula', occupied, values[3]],
        ['formula', owner, 1],
        ['predicate', above(occupied, 0), values[3] === 1],
      ] as const) {
        const result = await run(
          ['query', kind, 'Sword', ...from, '--expression', '-', '--emit', 'value'],
          0,
          observation,
        )
        assert.equal(result.value, expected)
      }
    }
    assert.equal(await content(), saved)
    return values
  }
  assert.deepEqual(await slots(), [1, 0, 1, 1])
  const transfer = changes(
    disconnect('A', 'Contains', 'Sword'),
    connect('B', relation(role, 'Sword', { slot: 2 })),
  )
  assert.equal(direct.edit(transfer).ok, true)
  await run(['apply', 'changes', ...session, ...pin(start.revision), '--stdin'], 0, transfer)
  assert.deepEqual(await slots(), [0, 1, 1, 0])
})

test('count rejects incompatible operands and leaves field checks to the linked game', async (t) => {
  const { run } = await opening(t)
  for (const argv of [
    formula,
    [...formula, 'Bag.Contains'],
    [...formula, 'Contains', '--path', '["slot"]'],
    [...formula, 'Contains', '--where', '[1]'],
    ['create', 'formula', 'ref', 'Health', '--where', '{}'],
    ['create', 'formula', 'literal', '--value', '2', '--entity', 'A'],
  ])
    assert.ok(!(await run(argv, 1)).ok)
  for (const options of [
    ['--where', '{"missing":1}'],
    ['--entity', 'Absent'],
  ]) {
    const invalid = (await run([...formula, 'Contains', ...options])).value
    const meter = entity('Meter', derive('Reading', invalid))
    const error = await run(['create', 'game', '--stdin'], 1, [role, meter])
    const expected = compileGameResult(game(role, meter))
    assert.equal(expected.ok, false)
    assert.deepEqual(error.error, expected.error)
    assert.deepEqual(error.locations[0].source, [
      1,
      'components',
      0,
      'value',
      ...(options[0] === '--where' ? ['where', 'missing'] : ['entity']),
    ])
  }
})
