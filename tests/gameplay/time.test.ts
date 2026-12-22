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
} from '../../src/engine/composition/index.js'
import { AbilityRuntime, gameplay } from '../../src/engine/gameplay/index.js'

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
