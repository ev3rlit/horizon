import assert from 'node:assert/strict'
import test from 'node:test'
import { compileGame, cue, ref, seconds } from 'everlight-engine/composition'
import { makeGazette } from './submit.mjs'

function observe(plan, inputs = []) {
  const outputs = []
  const run = plan.create({
    inputs,
    onEmit: ({ time, entity, name, value }) => outputs.push([time, entity, name, value]),
  })
  const state = () => [
    run.read(ref('Jury', 'margin')),
    run.read(ref('Press', 'editions')),
    run.read(ref('Press', 'copies')),
  ]
  return { run, state, outputs }
}

test('signed votes expire individually before review, new votes follow it', () => {
  const { run, state, outputs } = observe(compileGame(makeGazette({ lifetime: 1.5, threshold: 3 })))
  const check = (time, margin, editions, copies, weight) => {
    run.advanceTo(time)
    if (weight !== undefined) assert.deepEqual(run.send('vote', weight, 'Jury'), [])
    assert.deepEqual(state(), [margin, editions, copies])
    assert.equal(outputs.length, editions)
  }
  check(0, 0, 0, 0)
  check(0, -5, 0, 0, -5)
  check(0.5, 0, 0, 0, 5)
  check(0.5, 3, 0, 0, 3)
  check(0.5, 3, 0, 0, 0)
  check(0.999, 5, 0, 0, 2)
  check(1, 5, 1, 115)
  check(1, 1, 1, 115, -4)
  check(1.5, 6, 1, 115)
  check(1.999, 9, 1, 115, 3)
  check(2, 1, 1, 115)
  check(2, 6, 1, 115, 5)
  check(2.499, 4, 1, 115)
  check(2.5, 8, 1, 115)
  check(3, 8, 2, 124)
  check(3.499, 5, 2, 124)
  check(3.5, 0, 2, 124)
  check(10, 0, 2, 124)
  assert.deepEqual(outputs, [[1, 'Press', 'edition', 115], [3, 'Press', 'edition', 124]])
})

for (const lifetime of [1, 1.5, 2, 2.5, 3]) {
  for (const threshold of [1, 2, 3, 4, 5]) {
    test(`lifetime ${lifetime}, threshold ${threshold} · live, split replay and single jump`, () => {
      const options = Object.freeze({ lifetime, threshold })
      const declaration = makeGazette(options)
      const live = observe(compileGame(declaration))
      const plan = compileGame(JSON.parse(JSON.stringify(declaration)))
      const inputs = [cue(seconds(0.001), 'vote', threshold, 'Jury')]
      const replay = observe(plan, inputs)
      const jump = observe(plan, inputs)
      live.run.advanceTo(0.001)
      live.run.send('vote', threshold, 'Jury')
      for (const t of [0.001, 0.999, 1, 1.001, 1.501, 2, 2.001, 2.501, 3, 3.001, 4]) {
        live.run.advanceTo(t)
        replay.run.advanceTo(t)
        const count = Math.floor(Math.min(lifetime, t))
        const expected = [
          t < lifetime + 0.001 ? threshold : 0,
          count,
          count ? 100 + 3 * threshold : 0,
        ]
        assert.deepEqual(live.state(), expected)
        assert.deepEqual(replay.state(), expected)
        assert.deepEqual(replay.outputs, live.outputs)
      }
      jump.run.advanceTo(4)
      assert.deepEqual(jump.state(), live.state())
      assert.deepEqual(jump.outputs, live.outputs)
      assert.deepEqual(live.outputs, Array.from({ length: Math.floor(lifetime) },
        (_, i) => [i + 1, 'Press', 'edition', 100 + 3 * threshold]))
    })
  }
}
