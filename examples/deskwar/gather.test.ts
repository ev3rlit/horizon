import assert from 'node:assert/strict'
import test from 'node:test'
import { observe } from './checks'

test('G1: Gather retains one grant, removes it on exit and pays six on top of Budget', async () => {
  const stocks = []
  for (const variant of ['default', 'idle']) {
    const { observed, difference } = await observe(variant, 'cpu-20hz', 'gameplay', 'deskwar/gather')
    assert.equal(difference, null)
    assert.equal(observed.outcome, 'replayed')
    const rows = observed.facts.find((f) => f.id === 'rows')!.value as number[][]
    assert.deepEqual(
      rows.map(([tick]) => tick),
      [0, 40, 80, 81, 131, 160, 200],
    )
    stocks.push(rows.map(([, , stock]) => stock))
    if (variant === 'default') {
      assert.deepEqual(
        rows.map(([, count]) => count),
        [0, 1, 1, 0, 0, 1, 1],
      )
      assert.deepEqual(observed.facts.find((f) => f.id === 'handles')!.value, {
        retained: true,
        renewed: true,
        old: { status: 'Rejected', code: 'RemovedAbility', stateCommitted: false },
      })
    } else assert.ok(rows.every(([, count]) => count === 0))
  }
  const [commands, idle] = stocks
  assert.deepEqual(commands, [65, 71, 79, 79, 79, 87, 93])
  assert.deepEqual(idle, [65, 65, 67, 67, 67, 69, 69])
  assert.equal(commands[2] - commands[1] - (idle[2] - idle[1]), 6)
})
