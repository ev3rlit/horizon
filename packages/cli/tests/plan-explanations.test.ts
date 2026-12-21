import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  component,
  entity,
  game,
  emit,
  when,
  event,
  ref,
  planExplanationSchema,
} from '../../../src/engine/composition/index.js'
import { cli, expedition } from './process.js'

test('Every explain view accepts a positional declaration and the SDK unit ID, with generated source ranges', () => {
  for (const topic of ['plan', 'dependencies', 'effects', 'optimization']) {
    const { report, locations } = cli([
      'explain',
      topic,
      expedition,
      '--unit',
      'Scout.speed',
      '--locations',
    ]).value
    assert.equal(report.topic, topic)
    assert.equal(report.units.length, 1)
    assert.deepEqual(report.units[0].reads, ['Scout.pace', 'Scout.warmth'])
    assert.deepEqual(locations[0].path, report.units[0].path)
    assert.equal(locations[0].file, expedition)
    assert.deepEqual(locations[0].source, ['compose', 0, 'options'])
    assert.equal(planExplanationSchema.safeParse(report).success, true)
    const resource = report.resources?.find((r: { id: string }) => r.id === 'Scout.warmth')
    if (resource) assert.deepEqual(resource.readers.examples, ['Scout#1', 'Scout.speed'])
  }
})
test('CLI and SDK inspect the same game without creating a simulation', () => {
  const doc = game(
    entity('Mill', component('level', 1), when(event('fire'), emit('value', ref('level')))),
  )
  const plan = compileGame(doc)
  const expected = plan.explain({ topic: 'effects', limit: 1 })
  assert.ok(expected.ok)
  const report = cli(['explain', 'effects', '--stdin', '--limit', '1'], 0, JSON.stringify(doc))
  assert.deepEqual(report.value, expected.value)
  const saved = plan.create().snapshot()
  const checkpoint = cli(
    ['explain', 'plan', '-', '--unit', 'Mill#0', '--locations'],
    0,
    JSON.stringify(saved),
  ).value
  assert.deepEqual(checkpoint.locations[0].source, ['game', 'entities', 0, 'rules', 0])
})
