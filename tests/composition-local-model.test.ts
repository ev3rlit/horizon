import assert from 'node:assert/strict'
import test from 'node:test'
import {
  add,
  atomic,
  compileGame,
  component,
  detail,
  emit,
  entity,
  event,
  game,
  local,
  multiply,
  onError,
  parallel,
  payload,
  reason,
  recover,
  ref,
  reject,
  reported,
  seconds,
  sequence,
  set,
  wait,
  when,
  withValue,
  type Effect,
  type Output,
} from '../packages/engine/src/composition'

type Row = [time: number, event: string, amount: number]
const order = (rows: Row[]) =>
  rows.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]) || a[2] - b[2])

// The oracle is an invoice: each quote uses the rate and quantity at entry,
// plus the transport and packing charges of one carrier. No interpreter,
// compiled graph or engine state is used to price an order.
test('Timed invoices agree with integer prices through nested local values, errors and parallel delivery', (t) => {
  let seed = 18907
  const next = (n: number) => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 8) % n
  const total = local('total'),
    fee = local('fee'),
    rate = ref('price')
  const hold = (n: number) => wait(seconds(n / 100))
  let checkpoints = 0,
    events = 0
  for (let fixture = 0; fixture < 128; fixture++) {
    const carriers = Array.from({ length: 2 + next(4) }, (_, i) => ({
      label: 'ship' + i,
      charge: next(200),
      packing: next(12),
      pickup: 1 + next(4),
      delivery: 1 + next(4),
      refused: next(2) === 1,
      reversed: next(2) === 1,
    }))
    const routes = carriers.map(({ label, charge, packing, pickup, delivery, refused, reversed }) => {
      const receipt = atomic(sequence(emit(label, add(total, fee)), emit(label + 'Base', total)))
      const ship = (body: Effect) => sequence(hold(delivery), body)
      const retry = recover(
        reject(reason('packing.full', detail('added', fee))),
        onError('packing.full', withValue(fee, reported('added'), ship(receipt))),
      )
      const accept = sequence(hold(pickup), refused ? retry : ship(receipt))
      const chargeOnce = (body: Effect) => withValue(total, add(total, charge), body)
      const addPacking = (body: Effect) => withValue(fee, add(fee, packing), body)
      return reversed ? addPacking(chargeOnce(accept)) : chargeOnce(addPacking(accept))
    })
    const submit = withValue(
      total,
      multiply(rate, payload()),
      withValue(fee, payload(), sequence(parallel(...routes), emit('finished', total))),
    )
    const plan = compileGame(
      game(
        entity(
          'Desk',
          component('price', 0),
          when(event('order'), submit),
          when(event('adjust'), set(rate, payload())),
        ),
      ),
    )
    const actual: Row[] = [],
      expected: Row[] = []
    const observers = {
      onEmit: ({ time, name, value }: Output) => actual.push([Math.round(time * 1e6), name, value]),
    }
    let run = plan.create(observers)
    for (let i = 0; i < 4; i++) {
      const price = next(64),
        units = 1 + next(16),
        subtotal = price * units
      run.send('adjust', price)
      run.send('order', units)
      let completed = 0
      for (const route of carriers) {
        const at = (route.pickup + route.delivery) * 10000
        completed = Math.max(completed, at)
        const first = subtotal + route.charge
        expected.push(
          [at, route.label, first + units + route.packing],
          [at, route.label + 'Base', first],
        )
      }
      expected.push([completed, 'finished', subtotal])
    }
    run.send('adjust', -1)
    for (let step = 1; step <= 8 && run.inspect().waiting; step++) {
      const saved = JSON.parse(JSON.stringify(run.snapshot()))
      run.dispose()
      run = plan.restore(saved, observers)
      checkpoints++
      run.advanceToTick(step * 10000)
    }
    assert.equal(run.inspect().waiting, 0, 'fixture ' + fixture)
    assert.deepEqual(order(actual), order(expected), 'fixture ' + fixture)
    events += actual.length
    run.dispose()
  }
  assert.ok(checkpoints > 640)
  t.diagnostic(JSON.stringify({ fixtures: 128, orders: 512, checkpoints, events }))
})
