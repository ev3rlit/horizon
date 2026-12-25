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
} from '../packages/engine/src/composition/index.js'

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

test('a processor alarm wakes a large clock advance, joins existing timer ticks once and follows restored state', () => {
  const alarm: Processor<{ stop(): void }> = {
    id: 'Work',
    version: 1,
    link: () => ({
      dependencies: { reads: ['page'], writes: [], emits: ['bell', 'printed'] },
      open(host, saved) {
        type Due = number | null
        let due: Due = saved === undefined ? 500000 : (saved as Due)
        return {
          api: {
            stop() {
              due = null
            },
          },
          nextTick: () => due,
          prepare(tick) {
            if (tick !== due) return
            return () => {
              due = tick < 1500000 ? tick + 500000 : null
              host.publish('bell', tick)
            }
          },
          output(_entity, name) {
            if (name === 'page') host.publish('printed', host.simulation().tick)
          },
          save: () => due,
          dispose: () => {
            due = null
          },
        }
      },
    }),
  }
  const plan = compileGame(source, { processors: [alarm] })
  const record: ProcessorNotice[] = []
  const sim = plan.create({ onNotice: (n) => record.push(n) })
  sim.send('run')
  assert.equal(sim.nextTick, 500000)
  assert.equal(sim.inspect().next, 0.5)
  sim.advanceTo(0.65)
  const state = sim.snapshot()
  sim.processor(alarm).stop()
  assert.equal(sim.nextTick, 1000000)
  assert.ok(sim.rollback(state).ok)
  sim.advanceTo(3)
  assert.deepEqual(
    record.map((n) => [n.tick, n.name]),
    [
      [500000, 'bell'],
      [1000000, 'bell'],
      [1000000, 'printed'],
      [1500000, 'bell'],
    ],
  )
  assert.equal(sim.nextTick, null)
  const cold = plan.restore(state)
  cold.processor(alarm).stop()
  cold.advanceTo(3)
  assert.equal(cold.nextTick, null)
  cold.dispose()
  sim.dispose()
})
test('an invalid processor alarm cannot rewind, stall, recurse, or advance an idle clock while polling', () => {
  for (const alarm of [
    0,
    -1,
    0.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER,
    'nested',
    'advance',
  ] as const) {
    let armed = false
    const bad: Processor<null> = {
      id: 'Work',
      version: 1,
      link: () => ({
        dependencies: { reads: [], writes: [], emits: [] },
        open: (host) => ({
          api: null,
          nextTick() {
            if (!armed) return null
            if (alarm === 'nested') return host.simulation().nextTick
            if (alarm === 'advance') {
              host.simulation().advanceTo(1)
              return null
            }
            return alarm
          },
          save: () => null,
          dispose() {},
        }),
      }),
    }
    const sim = compileGame(fragment, { processors: [bad] }).create()
    armed = true
    assert.throws(
      () => sim.nextTick,
      typeof alarm === 'number' ? /processor.deadline/ : /processor.busy/,
    )
    assert.equal(sim.tick, 0)
    sim.dispose()
  }
})
test('an unending processor alarm is limited per seek and can be resumed', () => {
  const pulse: Processor<null> = {
    id: 'Work',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: [] },
      open: () => ({
        api: null,
        nextTick: (now) => now + 1,
        save: () => null,
        dispose() {},
      }),
    }),
  }
  const sim = compileGame(fragment, { processors: [pulse] }).create()
  const result = sim.tryAdvanceTo(0.100001)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'schedule.limit')
  assert.equal(result.error.context.committed, true)
  assert.equal(sim.tick, 100000)
  sim.advanceToTick(100001)
  assert.equal(sim.tick, 100001)
  sim.dispose()
})
