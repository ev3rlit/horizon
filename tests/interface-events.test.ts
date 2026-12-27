import assert from 'node:assert/strict'
import test from 'node:test'
import { createAlerts } from '../examples/interface-intent/alerts'
import { createInterfaceEvents } from '../packages/engine/src/interface/events'

const first = { key: 'Alerts.1.0', kind: 'danger' }
const second = { key: 'Alerts.2.0', kind: 'danger' }

test('P2-C · loss of one acknowledgement retries just that publication, never the alert command', (t) => {
  const stream = createInterfaceEvents()
  const source = createAlerts(stream.publish)
  t.after(source.close)
  const reader = {}
  const before = stream.cursor(reader)
  assert.deepEqual(stream.read(reader), { events: [], next: before })
  source.alert()
  const one = stream.read(reader, before)!
  assert.deepEqual(one.events, [first])
  assert.deepEqual(source.calls, [first.key])
  source.alert()
  const two = stream.read(reader, one.next)!
  assert.deepEqual(two.events, [second])
  assert.deepEqual(stream.read(reader, one.next), two)
  assert.deepEqual(stream.read(reader, before), { events: [first, second], next: two.next })
  assert.deepEqual(stream.read(reader, two.next), { events: [], next: two.next })
  assert.deepEqual(source.calls, [first.key, second.key, first.key])
})

test('P2-B/C · another scope, a restored stream and a revoked scope cannot resume a cursor', () => {
  const stream = createInterfaceEvents()
  const reader = { subject: 'Ada' }
  const other = { ...reader }
  const initial = stream.cursor(reader)
  stream.publish(first)
  const current = stream.cursor(reader)
  const valid = stream.cursor(other)
  assert.notEqual(current, valid)
  assert.equal(stream.read(other, current), undefined)
  assert.equal(stream.read(reader, 'unknown'), undefined)
  const restored = createInterfaceEvents()
  restored.publish(first)
  assert.equal(restored.read(reader, current), undefined)
  stream.forget(reader)
  assert.equal(stream.read(reader, initial), undefined)
  assert.equal(stream.read(reader, current), undefined)
  assert.notEqual(stream.cursor(reader), current)
  assert.deepEqual(stream.read(other, valid), { events: [], next: valid })
})

test('P2-C · cursor expiration requires a gap and an evicted key cannot reappear on a retry', () => {
  const stream = createInterfaceEvents(2)
  const scope = {}
  const before = stream.cursor(scope)
  const sameBatch = { key: 'Alerts.1.1', kind: 'danger' }
  stream.publish(first)
  const checkpoint = stream.cursor(scope)
  stream.publish(sameBatch)
  stream.publish(second)
  const end = stream.cursor(scope)
  assert.equal(stream.read(scope, before), undefined)
  assert.deepEqual(stream.read(scope, checkpoint), { events: [sameBatch, second], next: end })
  stream.publish(first)
  assert.deepEqual(stream.read(scope), { events: [sameBatch, second], next: end })
  assert.deepEqual(stream.read(scope, end), { events: [], next: end })
})

test('P2-B/C · only the public kind and key survive projection and stream validation', () => {
  for (const size of [NaN, 0, 1.5, 65537]) assert.throws(() => createInterfaceEvents(size), RangeError)
  const stream = createInterfaceEvents()
  const scope = {}
  const input = { ...first, observed: { cash: 12 } }
  stream.publish(input)
  input.kind = 'changed'
  const page = stream.read(scope)!
  assert.deepEqual(page.events, [first])
  assert.ok(Object.isFrozen(page) && Object.isFrozen(page.events) && Object.isFrozen(page.events[0]))
  for (const key of ['Other.2.0', 'Alerts.1', 'Alerts.2.0.1', 'Alerts.2.-1', 'Alerts.02.0']) {
    assert.throws(() => stream.publish({ key, kind: 'danger' }), RangeError)
  }
  assert.deepEqual(stream.read(scope), page)
})
