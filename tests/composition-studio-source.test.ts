import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { reviewSource } from '../src/studio/source-review'
import {
  game,
  entity,
  at,
  when,
  seconds,
  emit,
  reject,
  recover,
  onError,
  fail,
} from '../src/engine/composition'
const scene = (text: string, through?: number) =>
  reviewSource({ name: 'camp.json', format: 'json', text, through })

test('Studio inspects the original scenario with the packaged catalog and timestamp', () => {
  const name = 'works/expedition.scenario.yaml'
  const text = readFileSync(name, 'utf8')
  const result = reviewSource({ name, text, format: 'yaml', through: 5.5 })
  assert.deepEqual(result, {
    ok: true,
    kind: 'scenario',
    time: 5.5,
    entities: 2,
    rules: 6,
    outputs: 1,
    recovered: 0,
  })
})
test('A recovered rejection is a successful preview and its sound is only counted', () => {
  const data = game(
    entity(
      'Gate',
      when(at(seconds(2)), recover(reject('door.locked'), onError('door.locked', emit('knock')))),
    ),
  )
  const text = JSON.stringify(data)
  assert.deepEqual(scene(text, 2), {
    ok: true,
    kind: 'game',
    time: 2,
    entities: 1,
    rules: 1,
    outputs: 1,
    recovered: 1,
  })
  assert.deepEqual(scene(text, 1), {
    ok: true,
    kind: 'game',
    time: 1,
    entities: 1,
    rules: 1,
    outputs: 0,
    recovered: 0,
  })
})
test('A world inspector reports the exact nested game target and respects disabled simulations', () => {
  const source = JSON.parse(readFileSync('worlds/01-boreal.json', 'utf8'))
  source.simulation = {
    game: game(entity('Gate', when(at(seconds(1)), fail('invalid.latch')))),
    bindings: [],
    enabled: true,
  }
  const text = JSON.stringify(source)
  const report = scene(text, 1)
  if (report.ok) assert.fail()
  assert.equal(report.error.code, 'invalid.latch')
  const position = report.locations[0]
  assert.equal(JSON.parse(text.slice(position.start.offset, position.end.offset)).code, 'invalid.latch')
  source.simulation.enabled = false
  assert.equal(scene(JSON.stringify(source), 1).ok, true)
})
