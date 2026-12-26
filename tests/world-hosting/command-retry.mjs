// node --import tsx tests/world-hosting/command-retry.mjs
import assert from 'node:assert/strict'
import { buy, lookup, shop } from './command-fixture.mjs'
import { hz, seed, take } from './fixture.mjs'

const open = shop({ history: 1, capacity: 1 })
const warmup = 12
const repeats = 36
const requests = 2048
const modes = ['pending', 'final', 'lookup']
const samplesNs = Object.fromEntries(modes.map((m) => [m, []]))

function trial(mode) {
  const run = open()
  const { ada, host, step, outputs } = run
  try {
    const q = buy(ada)
    const accepted = take(ada.exchange(q))
    assert.equal(accepted.kind, 'accepted')
    if (mode !== 'pending') step()
    const client = mode === 'lookup' ? take(host.reconnect(ada.scope.participantId)) : ada
    const wire = mode === 'lookup' ? lookup(client, q) : q
    const expected = take(client.exchange(wire))
    if (mode === 'pending') assert.deepEqual(expected, accepted)
    else assert.equal(expected.status, 'applied')
    assert.equal(expected.epoch, mode === 'lookup' ? 2 : 1)
    assert.equal(expected.requestEpoch, 1)
    // Parse separate caller-owned data every time. Keep copies, game execution,
    // assertions and the original admission outside the timed region.
    const inputs = Array.from({ length: requests }, () => structuredClone(wire))
    const responses = Array(requests)
    const start = process.hrtime.bigint()
    for (let i = 0; i < requests; i++) responses[i] = client.exchange(inputs[i])
    const elapsed = Number(process.hrtime.bigint() - start)
    for (const response of responses) assert.deepEqual(take(response), expected)
    const pending = Number(mode === 'pending')
    assert.deepEqual(take(host.inspect(ada.scope.participantId)), {
      acceptedThrough: 1,
      finalizedThrough: 1 - pending,
      halted: false,
      retained: [{ sequence: 1, step: 1, order: 1 }],
    })
    assert.equal(run.pending(), pending)
    if (pending) {
      assert.deepEqual(run.state(), [8, 20, 0])
      assert.deepEqual(outputs, [])
      step()
    }
    assert.deepEqual(run.state(), [6, 12, 2])
    assert.deepEqual(outputs, [[0, 'supplied', 2]])
    return elapsed
  } finally {
    run.close()
  }
}
for (let i = 0; i < warmup + repeats; i++) {
  const offset = i % modes.length
  const order = modes.slice(offset).concat(modes.slice(0, offset))
  if (Math.floor(i / modes.length) % 2) order.reverse()
  for (const mode of order) {
    const elapsed = trial(mode)
    if (i >= warmup) samplesNs[mode].push(elapsed)
  }
}
console.log(
  JSON.stringify({
    node: process.version,
    seed,
    hz,
    history: 1,
    capacity: 1,
    requests,
    warmup,
    repeats,
    failures: 0,
    samplesNs,
  }),
)
