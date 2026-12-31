import assert from 'node:assert/strict'
import test from 'node:test'
import * as c from '../packages/engine/src/composition/index.js'
import { committedColumns } from '../packages/engine/src/composition/processor.js'

test('A column journal belongs only to its owner and the installation of one committed prefix', () => {
  const probe: c.Game = {
    version: 1,
    entities: [],
    systems: [],
    processors: [{ id: 'Witness', version: 1, parameters: null }],
  }
  const other = c.compileGame(c.game(c.entity('Bank', c.component('Gold', 0)))).create()
  const updates: string[][] = []
  const notices: number[] = []
  const observer: c.Processor = {
    id: 'Witness',
    version: 1,
    link: () => ({
      dependencies: { reads: ['Bank.Gold', 'Bank.Rate'], writes: [], emits: [] },
      open(host) {
        return {
          api: {},
          settle(receipt) {
            const owner = host.simulation()
            const journal = committedColumns(receipt, owner)
            assert.equal(committedColumns(receipt, other), undefined)
            assert.equal(committedColumns({ ...receipt }, owner), undefined)
            assert.deepEqual(Object.keys(receipt).sort(), ['cause', 'outputs', 'sequence', 'tick'])
            if (receipt.cause !== 'game') {
              assert.equal(journal, undefined)
              return
            }
            assert.ok(journal)
            updates.push(Array.from(journal.previous.keys(), (slot) => journal.names[slot]))
            return () => {
              assert.equal(committedColumns(receipt, owner), undefined)
              notices.push(receipt.sequence)
            }
          },
          save: () => null,
          dispose() {},
        }
      },
    }),
  }
  const withdraw = c.sequence(c.increment('Gold', -3), c.set('Rate', c.divide(10, c.payload())))
  const game = c.game(
    probe,
    c.entity(
      'Bank',
      c.component('Gold', 10),
      c.component('Rate', 0),
      c.when(c.event('withdraw'), withdraw),
    ),
  )
  const plan = c.compileGame(game, { processors: [observer] })
  const run = plan.create()
  try {
    assert.throws(() => run.send('withdraw', 0))
    assert.deepEqual(updates, [['Bank.Gold']])
    assert.deepEqual(notices, [1])
    run.send('withdraw', 2)
    assert.deepEqual(updates[1], ['Bank.Gold', 'Bank.Rate'])
    assert.deepEqual(notices, [1, 2])
    const restored = plan.restore(run.snapshot())
    try {
      restored.send('withdraw', 2)
      assert.deepEqual(updates[2], ['Bank.Gold'])
      assert.deepEqual(notices, [1, 2, 3])
    } finally {
      restored.dispose()
    }
  } finally {
    run.dispose()
    other.dispose()
  }
})
