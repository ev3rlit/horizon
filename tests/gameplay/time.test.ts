import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  entity,
  event,
  when,
  emit,
  game,
  type Processor,
} from '../../packages/engine/src/composition/index.js'
import { AbilityRuntime, gameplay, effect } from '../../packages/engine/src/gameplay/index.js'

const abilities = AbilityRuntime.processor()
const clock = gameplay({ definitions: [], actors: [{ id: 'Clock', attributes: [] }] })
const plan = compileGame(clock, { processors: [abilities] })
const us = 1e-6

test('public clock correction is rounded time minus requested seconds, including a cold start between ticks', () => {
  const run = plan.create(),
    api = run.processor(abilities)
  assert.equal(api.correction, 0)
  const result = api.advance(0.25 * us)
  assert.equal(result.status, 'Succeeded')
  assert.equal(result.stateCommitted, true)
  assert.equal(api.time, 0)
  assert.equal(api.correction, -0.25 * us)
  assert.equal(api.advanceCount, 0)
  const restored = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  for (const owner of [run, restored]) {
    const service = owner.processor(abilities)
    assert.equal(service.correction, -0.25 * us)
    assert.equal(service.advance(0.25 * us).status, 'Succeeded')
    assert.equal(service.time, us)
    assert.equal(service.correction, 0.5 * us)
    assert.equal(service.actor('Clock').time, us)
    assert.equal(service.advance(0.5 * us).status, 'Succeeded')
    assert.equal(service.correction, 0)
    assert.equal(owner.tick, 1)
    assert.equal(service.advanceCount, 1)
    owner.dispose()
  }
})
test('a refused interval leaves earlier carry intact', () => {
  const run = plan.create(),
    api = run.processor(abilities)
  api.advance(0.25 * us)
  const huge = api.advance(1e16)
  assert.equal(huge.status, 'Rejected')
  assert.equal(huge.stateCommitted, false)
  assert.equal(api.correction, -0.25 * us)
  assert.equal(api.advance(0.25 * us).status, 'Succeeded')
  assert.equal(run.tick, 1)
  run.dispose()
})
test('when a later processor fails after the requested tick commits, its fractional remainder survives', () => {
  const peripheral: Processor<null> = {
    id: 'Relay',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: [] },
      open: () => ({
        api: null,
        prepare: () => () => {
          throw Error('cannot signal')
        },
        save: () => null,
        dispose() {},
      }),
    }),
  }
  const run = compileGame(
    game(clock, {
      version: 1,
      entities: [],
      systems: [],
      processors: [{ id: 'Relay', version: 1, parameters: null }],
    }),
    { processors: [abilities, peripheral] },
  ).create()
  const api = run.processor(abilities)
  const result = api.advance(0.75 * us)
  assert.equal(result.status, 'Error')
  assert.equal(result.stateCommitted, true)
  assert.equal(run.tick, 1)
  assert.equal(api.correction, 0.25 * us)
  assert.equal(api.advance(0.25 * us).status, 'Succeeded')
  assert.equal(api.correction, 0)
  assert.equal(run.tick, 1)
  run.dispose()
})
test('a busy simulation rejects a sub-tick advance without banking the refused duration', () => {
  const p = compileGame(game(entity('Bell', when(event('hit'), emit('ring'))), clock), {
    processors: [abilities],
  })
  const results: { status: string; stateCommitted: boolean }[] = []
  const run = p.create({
    onEmit() {
      results.push(run.processor(abilities).advance(0.25 * us))
    },
  })
  run.send('hit')
  assert.equal(results.length, 1)
  assert.equal(results[0].status, 'Rejected')
  assert.equal(results[0].stateCommitted, false)
  assert.equal(run.processor(abilities).correction, 0)
  run.dispose()
})

test('a far future finite deadline cannot expire while preflighting an ordinary tick', () => {
  const content = gameplay({
    definitions: [effect('LongWinter', { duration: Number.MAX_VALUE, grantedTags: ['Snow'] })],
    actors: [{ id: 'Valley', attributes: [] }],
  })
  const run = compileGame(content, { processors: [abilities] }).create()
  const service = run.processor(abilities)
  const valley = service.actor('Valley')
  assert.equal(service.advance(0.125).status, 'Succeeded')
  assert.equal(valley.apply('LongWinter').status, 'Succeeded')
  let calls = 0
  assert.equal(valley.scheduleTask(Number.MAX_VALUE, () => calls++).status, 'Succeeded')
  assert.equal(service.advance(0.125).status, 'Succeeded')
  // gas-ts 0.5.0 produced [0, 1] here. The eight-ulp tolerance itself
  // overflowed before the final multiply by epsilon.
  assert.deepEqual([valley.snapshot().effects.length, calls], [1, 0])
  assert.equal(valley.readTagCount('Snow'), 1)
  run.dispose()
})
test('clock overflow guards skip dormant owners until a local scale actually approaches overflow', (t) => {
  const run = plan.create()
  const service = run.processor(abilities)
  const owner = service.actor('Clock')
  const probe = t.mock.method(Object.getPrototypeOf(owner) as typeof owner, 'localTimeAt')
  run.advanceTo(1)
  assert.equal(probe.mock.callCount(), 0)
  assert.equal(owner.setTimeScale(Number.MAX_VALUE).status, 'Succeeded')
  assert.equal(service.advance(0.25).status, 'Succeeded')
  const base = owner.time
  const overflow = service.advance(2)
  assert.notEqual(overflow.status, 'Succeeded')
  assert.equal(run.tick, 1_250_000)
  assert.equal(owner.time, base)
  run.dispose()
})
