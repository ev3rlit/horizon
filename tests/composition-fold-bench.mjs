import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  game,
  entity,
  component,
  when,
  event,
  increment,
  guard,
  compileGame,
  add,
  minimum,
  maximum,
  multiply,
  divide,
  ref,
  payload,
  above,
  below,
  and,
} from 'everlight-engine/composition'

// Workshop configuration is authored from the nominal batch, price tables,
// and discount factors. Only the order quantity is known when a shipment arrives.
const crate = minimum(16, add(6, multiply(2, 3)))
const units = multiply(crate, maximum(1, divide(add(6, 2), 4)))
const unitPrice = divide(multiply(5, 6), add(1, 2))
const invoice = multiply(multiply(units, unitPrice), payload())
const valid = and(above(crate, 0), below(units, 40), above(unitPrice, 0))
const plan = compileGame(
  game(
    entity(
      'Depot',
      component('balance', 0),
      when(event('ship'), guard(valid, increment('balance', invoice))),
    ),
  ),
)
const orders = 65536
const prices = []
for (let pass = 0; pass < 9; pass++) {
  const run = plan.create()
  const start = performance.now()
  for (let i = 0; i < orders; i++) run.send('ship', 1 + (i % 4))
  const elapsed = performance.now() - start
  assert.equal(run.read(ref('Depot', 'balance')), (orders / 4) * 10 * 24 * 10)
  run.dispose()
  if (pass >= 2) prices.push(elapsed)
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      orders,
      warmups: 2,
      folded: plan.graph.folded,
      samplesMs: prices,
      medianMs: prices.toSorted((a, b) => a - b)[3],
    },
    null,
    2,
  ),
)
