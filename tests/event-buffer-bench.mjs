import { cpus } from 'node:os'
import assert from 'node:assert/strict'
import {
  batch,
  compileGame,
  component,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  message,
  multiply,
  numberInput,
  payload,
  ref,
  when,
} from 'everlight-engine/composition'

// The request batch is authored once. Time all validation, queueing, delivery,
// per-entry outcomes and finalization. There is no I/O inside a sample.
const count = 4096
const gamePlan = compileGame(
  game(
    entity(
      'TradingPost',
      component('balance', 0),
      when(
        event('pay', field('units', integerInput(1, 10)), field('price', numberInput(0, 50))),
        increment('balance', multiply(payload('units'), payload('price'))),
      ),
      when(event('fee'), increment('balance', payload())),
    ),
  ),
)
const balance = ref('TradingPost', 'balance')
let expected = 0
const orders = batch(
  Array.from({ length: count }, (_, i) => {
    if (i % 4 === 0) {
      expected -= 2
      return message('fee', -2)
    }
    const units = (i % 10) + 1,
      price = (i % 16) / 2
    expected += units * price
    return message('pay', { units, price })
  }),
)
const routes = ['direct', 'push', 'append']
const samples = Object.fromEntries(routes.map((name) => [name, []]))
const sessions = Object.fromEntries(
  routes.map((name) => {
    const run = gamePlan.create()
    return [name, { run, buffer: run.eventBuffer(count).value, passes: 0 }]
  }),
)
function measure(name, record) {
  const part = sessions[name]
  const { run, buffer } = part
  let successes = 0
  const start = performance.now()
  if (name === 'direct') {
    for (const cmd of orders.items) if (run.trySend(cmd.event, cmd.value, cmd.entity).ok) successes++
  } else {
    if (name === 'push') {
      for (const cmd of orders.items)
        if (!buffer.push(cmd.event, cmd.value, cmd.entity).ok) throw Error('rejected input')
    } else if (!buffer.append(orders).ok) throw Error('rejected batch')
    for (const entry of buffer.drain().value.items) if (!entry.error) successes++
  }
  const elapsed = performance.now() - start
  assert.equal(successes, count)
  assert.equal(run.read(balance), expected * ++part.passes)
  assert.equal(buffer.size, 0)
  if (record) samples[name].push(elapsed)
}
for (let i = 0; i < 10; i++) {
  for (const name of routes) measure(name, i >= 2)
  for (const name of routes.toReversed()) measure(name, i >= 2)
}
const median = (list) => {
  const ordered = list.toSorted((a, b) => a - b)
  return +((ordered[7] + ordered[8]) / 2).toFixed(3)
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      cpu: cpus()[0].model,
      inputs: count,
      fields: 3072,
      scalar: 1024,
      expected,
      samplesMs: samples,
      medianMs: Object.fromEntries(routes.map((name) => [name, median(samples[name])])),
      numericStorage: sessions.append.buffer.stats(),
    },
    null,
    2,
  ),
)
