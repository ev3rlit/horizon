import test from 'node:test'
import * as e from '../packages/engine/src/composition'
import assert from 'node:assert/strict'
// Reproduce failures with the fixture index and the fixed 32-bit seed.
test('A restored continuation matches an uninterrupted run at every observed tick for 1200 generated declarations', () => {
  let s = 41847
  const draw = (n: number) => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) >>> 8) % n
  function make(d: number): e.Effect {
    const next = () => make(d - 1)
    const w = () => e.wait(e.seconds(0.25 + 0.25 * draw(4)))
    switch (draw(d ? 12 : 4)) {
      case 0:
        return w()
      case 1:
        return e.increment('a', 1)
      case 2:
        return e.emit('touch', e.payload())
      case 3:
        return e.reject('oops')
      case 4:
        return e.sequence(next(), next(), next())
      case 5:
        return e.parallel(next(), next())
      case 6:
        return e.guard(e.above(1, 0), next(), next())
      case 7:
        return e.chance(e.P(0.8), next())
      case 8:
        return e.recover(next(), e.onError('oops', next()))
      case 9:
        return e.sequence(w(), next())
      case 10:
        return e.parallel(e.sequence(w(), next()), next(), e.sequence(w(), next()))
      default:
        return e.recover(e.reject('oops'), e.onError('oops', e.sequence(w(), next())))
    }
  }
  let samples = 0
  for (let i = 0; i < 1200; i++) {
    const effect = e.sequence(make(4), e.emit('done'))
    const plan = e.compileGame(
      e.game(e.entity('Life', e.component('a', 0), e.when(e.event('run'), effect))),
    )
    const events: unknown[] = []
    const observe = (log: unknown[]) => ({
      onEmit: (v: e.Output) => log.push(v),
      onError: (v: e.EngineIssue) => log.push(v),
      onDecision: (v: e.Decision) => log.push(v),
    })
    const run = plan.create(observe(events))
    run.trySend('run', 2)
    for (let step = 0; step < 32 && run.inspect().waiting; step++) {
      const snap = run.snapshot()
      try {
        events.length = 0
        const restored: unknown[] = []
        const next = plan.restore(JSON.parse(JSON.stringify(snap)), observe(restored))
        assert.deepEqual(next.snapshot(), snap)
        assert.deepEqual(next.tryAdvanceTo(next.time + 0.25), run.tryAdvanceTo(run.time + 0.25))
        assert.deepEqual(next.snapshot(), run.snapshot())
        assert.deepEqual(restored, events)
      } catch (error) {
        throw new Error(
          'Fixture ' + i + ', step ' + step + ' · ' + JSON.stringify({ effect, flow: snap.flow }),
          { cause: error },
        )
      }
      samples++
    }
  }
  assert.ok(samples > 3000)
})
