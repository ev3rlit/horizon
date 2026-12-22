import { type Lane } from './content'
import { harbor, plan, upgradeSave, type Order } from './game'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { voyage, type Strategy } from './pilots'

// A change to the static plan can invalidate saved runs even if the four
// strategies still win or lose at exactly the same tick. Recorded on c91ea6e5.
test('the original serialized plan remains directly restorable without migration', () => {
  const original = '136b24b2bfd6ab377bba0d42016428b77c8e6ce9c001d65369fff79a93611f23'
  const h = harbor()
  try {
    h.start()
    h.tick()
    const snapshot = JSON.parse(JSON.stringify(h.run.snapshot()))
    assert.equal(createHash('sha256').update(JSON.stringify(snapshot.game)).digest('hex'), original)
    assert.equal(upgradeSave(snapshot), snapshot)
    const resumed = plan.restore(snapshot)
    try {
      assert.deepEqual(resumed.snapshot(), h.run.snapshot())
    } finally {
      resumed.dispose()
    }
  } finally {
    h.run.dispose()
  }
})

// Recorded against 7406f906. Hash all dynamic state, including the command
// cursor and GAS clocks. The immutable game IR changes with the declaration.
function trace(seed: number, style: Strategy) {
  const { orders } = voyage(seed, style, true) as {
    orders: {
      command?: Order
      level: number
      step?: number
      lane?: Lane
    }[]
  }
  const h = harbor(undefined, seed)
  const hash = createHash('sha256')
  const record = (value: unknown) => hash.update(JSON.stringify(value) + '\n')
  const checkpoint = () => {
    const { game, ...dynamic } = h.run.snapshot()
    record(dynamic)
  }
  try {
    for (let level = 1; level <= 5 && !h.terminal(); level++) {
      const wave = orders.filter((o) => o.level === level)
      record(h.arrivals)
      for (const { command } of wave)
        if (command) {
          record(h.quote(command))
          assert.ok(h.order(command))
        }
      assert.ok(h.start())
      for (let step = 0; step < 2200 && h.state.phase === 'sailing'; step++) {
        const order = wave.find((o) => o.step === step)
        if (order?.lane) assert.ok(h.ring(order.lane))
        h.tick()
        record([
          h.state,
          h.events.splice(0),
          h.light.read('Health'),
          h.light.read('Silver'),
          h.light.read('Echo'),
          h.cooldown(),
        ])
        if (step % 100 === 0) checkpoint()
      }
      checkpoint()
    }
    assert.ok(h.terminal())
    return hash.digest('hex')
  } finally {
    h.run.dispose()
  }
}
const reference = {
  idle: 'adf97e3a174149828349fd86027d568bd1c269a7e4ed41970511e8bff75d4318',
  repeat: 'efcf43ec8106e95abee0b0555f81c3117f2f0fb29a9181d3a2124b82c3276a37',
  crossfire: '80055e7b404866cc2f91da17a70c8477fd76c318d9706d2264976be96673af20',
  lens: '7a0920747a86c637612022b4c03517bb6dc1d6fc9d405bcbaf6dfceda4c5d15d',
}
for (const style of Object.keys(reference) as Strategy[])
  test('7406f906 full voyage trace / ' + style, () => assert.equal(trace(73, style), reference[style]))
