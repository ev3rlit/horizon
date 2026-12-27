import assert from 'node:assert/strict'
import test from 'node:test'
import { displayFor } from './fixtures/ford-display'
import { effects, input, point, runFord, take } from './fixtures/ford-execution'

test('a foreign world or generation cannot replace the last published ford or consume its feedback', async () => {
  const f = runFord()
  const view = await displayFor(f.world.read(), f)
  try {
    f.step(1)
    const c = f.tape[1]
    const previous = view.pinned()
    for (const scope of [
      { ...f.scope, id: 'elsewhere' },
      { ...f.scope, generation: f.scope.generation - 1 },
    ]) {
      assert.throws(() => view.publish({ ...c, scope }), /render.generation/)
      assert.equal(view.pinned(), previous)
      assert.equal(view.attempts.length, 0)
    }
    assert.equal(view.publish(c).stamp.revision, 2)
  } finally {
    view.close()
    f.close()
  }
})

test('feedback must match the committed source before either view receives the new cut', async () => {
  const f = runFord()
  const view = await displayFor(f.world.read(), f)
  try {
    for (let seq = 1; seq <= 3; seq++) f.step(seq)
    for (const c of f.tape.slice(1, 23)) view.publish(c, effects(c))
    const previous = view.pinned()
    const current = f.world.read()
    const [event] = effects(current)
    const foreign = { ...event, source: { ...event.source, scope: { ...f.scope, id: 'elsewhere' } } }
    for (const invalid of [[], [event, event], [foreign], [{ ...event, at: event.at - 1 }]]) {
      assert.throws(() => view.publish(current, invalid), /feedback mismatch/)
      assert.equal(view.pinned(), previous)
      assert.deepEqual(view.unread, [])
      assert.deepEqual(f.unread, [event])
      assert.equal(view.attempts.length, 0)
    }
    view.publish(current, [event])
    const request = await view.request(0, 0)
    assert.equal(request.committedThrough, 191667)
    const first = take(await view.submit())
    const repeated = await Promise.all([view.submit(), view.submit()])
    for (const result of repeated) {
      const shown = take(result)
      assert.deepEqual(shown.inputStamp, first.inputStamp)
      assert.deepEqual(shown.execution.notices, [])
    }
    assert.deepEqual(
      view.attempts.map((a) => a.stage),
      ['S', 'A', 'B'],
    )
    assert.deepEqual(view.accepted, [event])
    assert.deepEqual(f.unread, [])
  } finally {
    view.close()
    f.close()
  }
})

test('the analytic ramp distinguishes a wet wheel from a deep wheel across the entire transition', () => {
  assert.equal(input.ground.levelMm, 200)
  for (let x = 0; x <= 2000; x++) {
    const y = (Math.max(0, x - 1000) * 2) / 5
    const expected = Math.max(0, 200 - Math.round(y))
    const { height, depth, deep } = point(x, 1500)
    assert.ok(Math.abs(height - y) <= 0.001)
    assert.equal(depth, expected)
    assert.equal(deep, expected > 110)
    assert.equal(point(x, 1500, 0).depth, null)
  }
})
