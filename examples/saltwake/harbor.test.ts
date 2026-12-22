import assert from 'node:assert/strict'
import test from 'node:test'
import { harbor } from './harbor'
test('ring turns only the chosen current and a new process resumes its remaining life without paying again', () => {
  const h = harbor()
  assert.ok(!h.ring('north'))
  h.start()
  for (let i = 0; i < 80; i++) h.tick()
  const [a, , b] = h.state.fleet,
    x = a.d,
    y = b.d
  assert.ok(h.ring('north'))
  assert.equal(h.light.read('Echo'), 0)
  assert.ok(!h.ring('south'))
  h.tick()
  assert.ok(a.d < x && b.d > y)
  const snapshot = JSON.parse(JSON.stringify(h.run.snapshot()))
  const twin = harbor(snapshot)
  assert.deepEqual(twin.run.snapshot(), snapshot)
  assert.deepEqual(twin.events, [])
  for (let i = 0; i < 59; i++) {
    h.tick()
    twin.tick()
  }
  assert.equal(twin.view('north'), 1)
  assert.deepEqual(h.run.snapshot(), twin.run.snapshot())
  h.run.dispose()
  twin.run.dispose()
})
