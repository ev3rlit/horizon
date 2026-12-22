import { strict as assert } from 'node:assert'
import test from 'node:test'
import {
  compileGame,
  compileGameResult,
  game,
  entity,
  emit,
  when,
  event,
  after,
  seconds,
  restoreGame,
  type Processor,
  type ProcessorNotice,
  type Game,
} from '../src/engine/composition/index.js'

const fragment: Game = {
  version: 1,
  entities: [],
  systems: [],
  processors: [{ id: 'Work', version: 1, parameters: 10 }],
}
const source = game(fragment, entity('Press', when(event('run'), after(seconds(1), emit('page', 1)))))
const work: Processor<{ read(): number }> = {
  id: 'Work',
  version: 1,
  link(multiplier) {
    if (typeof multiplier !== 'number') throw Error('invalid multiplier')
    return {
      dependencies: { reads: ['page'], writes: ['count'], emits: ['proof'] },
      open(host, saved = 0) {
        if (typeof saved !== 'number') throw Error('invalid progress')
        let count = saved
        const commands = host.commands()
        return {
          api: { read: () => count },
          prepare(tick) {
            if (tick > 3e6) throw Error('time budget')
            const delta = tick - host.simulation().tick
            return () => {
              count += (delta / 1e6) * multiplier
            }
          },
          output(_, name, value) {
            if (name !== 'page') return
            commands.run(() => {
              count += value
              commands.committed()
              commands.enqueue([() => host.publish('proof', count)])
            })
          },
          save: () => count,
          dispose() {
            count = -1
          },
        }
      },
    }
  },
}
const options = { processors: [work] }
test('a typed partition shares sample, output, restore, rollback, and disposal with the run', () => {
  const plan = compileGame(source, options)
  assert.deepEqual(plan.processors[0].writes, ['count'])
  const seen: ProcessorNotice[] = []
  const run = plan.create({ onNotice: (n) => seen.push(n) })
  const stale = run.processor(work)
  run.send('run')
  run.advanceTo(0.5)
  const state = JSON.parse(JSON.stringify(run.snapshot()))
  const restored = restoreGame(state, { onNotice: (n) => seen.push(n) }, options)
  assert.equal(seen.length, 0)
  for (const sim of [run, restored]) {
    sim.advanceTo(1)
    assert.equal(sim.processor(work).read(), 11)
    assert.throws(() => sim.advanceTo(4))
    assert.equal(sim.tick, 1e6)
    assert.equal(sim.processor(work).read(), 11)
  }
  assert.deepEqual(
    seen.map((n) => [n.tick, n.value]),
    [
      [1e6, 11],
      [1e6, 11],
    ],
  )
  assert.equal(run.rollback(state).ok, true)
  assert.equal(stale.read(), -1)
  run.advanceTo(1.5)
  assert.equal(run.processor(work).read(), 16)
  assert.equal(restored.processor(work).read(), 11)
  const live = run.processor(work)
  run.dispose()
  assert.equal(live.read(), -1)
  restored.dispose()
})
test('registrations are explicit and a malformed candidate does not displace a healthy partition', () => {
  const missing = compileGameResult(source)
  assert.ok(!missing.ok)
  assert.equal(missing.error.code, 'processor.missing')
  assert.deepEqual(missing.error.path, ['processors', 0, 'id'])
  assert.throws(() => compileGame(game(source, fragment), options), /duplicate/)
  assert.throws(() => compileGame(source, { processors: [{ ...work, version: 2 }] }), /version/)
  const plan = compileGame(source, options)
  const run = plan.create()
  const state = run.snapshot()
  const api = run.processor(work)
  assert.throws(() => restoreGame(state), /missing/)
  assert.equal(run.rollback({ ...state, processors: undefined }).ok, false)
  assert.equal(
    run.rollback({ ...state, processors: [{ id: 'Work', version: 1, state: 'bad' }] }).ok,
    false,
  )
  assert.equal(run.processor(work), api)
  run.advanceTo(1)
  assert.equal(api.read(), 10)
  run.dispose()
})
