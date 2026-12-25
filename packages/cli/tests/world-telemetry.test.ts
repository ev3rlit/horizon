import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  component,
  cue,
  emit,
  entity,
  event,
  game,
  increment,
  ref,
  rule,
  seconds,
  timeline,
  when,
} from '../../../src/engine/composition/index.js'
import { defineWorld } from '../../../src/engine/world.js'
import { project } from './sessions.js'
import { cli } from './process.js'
import sky from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const subject = ref('Ship', 'Fuel')
const score = {
  game: game(
    entity(
      'Ship',
      component('Fuel', 55),
      rule('burn', when(event('boost'), increment('Fuel', -3), emit('remaining', ref('Fuel')))),
    ),
  ),
  bindings: [],
  inputs: [cue(seconds(0.125), 'boost', 1, 'Ship')],
}
const world = defineWorld({ ...sky, simulation: score })
const json = JSON.stringify(world)
const cause = ['explain', 'cause', 'Ship.Fuel']
test('a world uses the same timeline as the editor, including output delivery, replay and original paths', async (t) => {
  const { dir, call } = await project(t)
  writeFileSync(join(dir, 'pilot.json'), json)
  const run = timeline(score, world.seed, { telemetry: { level: 'detail' } })
  run.playTo(0.25)
  const live = run.trySend(0.25, 'boost', 1, 'Ship')
  assert.ok(live.ok)
  run.playTo(1)
  const recording = JSON.stringify(run.recording())
  const replay = ['-f', 'pilot.json', '--tick', '1000000', '--replay', '-']
  const { report, locations } = call([...cause, ...replay, '--locations'], 0, recording).value
  const result = run.explainCause(subject)
  assert.ok(result.ok)
  assert.equal(report.value, 49)
  assert.equal(report.tick, 1e6)
  assert.ok(
    locations.some(
      (row: { source: unknown[] }) => row.source.slice(0, 3).join('.') === 'simulation.game.entities',
    ),
  )
  const review = timeline({ ...score, inputs: run.recording() }, world.seed, {
    telemetry: { level: 'detail' },
  })
  review.playTo(1)
  const expected = review.explainCause(subject)
  assert.ok(expected.ok)
  assert.deepEqual(report, expected.value)
  assert.equal(report.value, result.value.value)
  assert.deepEqual(call(['inspect', 'telemetry', ...replay], 0, recording).value, review.telemetry())
  assert.equal(call([...cause, '-f', 'pilot.json', '--at', '1s']).value.value, 52)
  assert.equal(call([...cause, '-f', 'pilot.json', '--seed', '3'], 1).error.code, 'input.conflict')
  run.dispose()
  review.dispose()
})
test('world inspection keeps exact ticks and refuses a disabled run', () => {
  const tick = 9_000_000_000_000_001
  const report = cli([...cause, '--stdin', '--tick', String(tick)], 0, json).value
  assert.equal(report.tick, tick)
  assert.equal(report.value, 52)
  const disabled = { ...world, simulation: { ...score, enabled: false } }
  assert.equal(cli([...cause, '--stdin'], 1, JSON.stringify(disabled)).error.code, 'world.simulation')
})
