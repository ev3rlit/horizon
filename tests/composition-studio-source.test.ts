import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { reviewSource } from '../works/review'
import {
  game,
  compileGame,
  entity,
  at,
  when,
  seconds,
  emit,
  reject,
  recover,
  onError,
  fail,
  after,
} from '../packages/engine/src/composition'
import type { Save } from '../packages/engine/src/persistence'
const scene = (text: string, through?: number) =>
  reviewSource({ name: 'camp.json', format: 'json', text, through })

function camp(): Save {
  const run = compileGame(
    game(
      entity(
        'Bell',
        when(at(seconds(0.5)), emit('first'), after(seconds(1), emit('next'))),
        when(at(seconds(2)), fail('bell.broken')),
      ),
    ),
  ).create()
  run.advanceTo(1)
  const snapshot = run.snapshot()
  run.dispose()
  return {
    kind: 'everlight.save',
    version: 1,
    id: 'bell',
    gameVersion: 3,
    revision: 9,
    slot: 'west',
    snapshot,
  }
}
test('Saved games and raw snapshots start at their tick and count only future outputs', () => {
  const saved = camp()
  const text = JSON.stringify(saved)
  assert.deepEqual(scene(text), {
    ok: true,
    kind: 'save',
    time: 1,
    entities: 1,
    rules: 2,
    outputs: 0,
    recovered: 0,
    save: { id: 'bell', gameVersion: 3, slot: 'west', revision: 9 },
  })
  assert.deepEqual(scene(JSON.stringify(saved.snapshot), 1.5), {
    ok: true,
    kind: 'snapshot',
    time: 1.5,
    entities: 1,
    rules: 2,
    outputs: 1,
    recovered: 0,
  })
  const error = scene(text, 2)
  if (error.ok) assert.fail()
  const [location] = error.locations
  assert.equal(location.code, 'bell.broken')
  assert.deepEqual(location.source.slice(0, 3), ['snapshot', 'game', 'entities'])
  assert.equal(JSON.parse(text.slice(location.start.offset, location.end.offset)).code, 'bell.broken')
  const earlier = scene(text, 0.5)
  if (earlier.ok) assert.fail()
  assert.equal(earlier.error.code, 'runtime.time')
  assert.equal(earlier.error.context.currentTick, 1_000_000)
})
test('A corrupt cursor selects the saved value, while an envelope failure selects the outer revision', () => {
  const saved = camp()
  const yaml = stringify({ ...saved, snapshot: { ...saved.snapshot, cursor: 77 } })
  const report = reviewSource({ name: 'camp.yml', format: 'yaml', text: yaml })
  if (report.ok) assert.fail()
  const [location] = report.locations
  assert.equal(report.error.code, 'snapshot.invalid')
  assert.deepEqual(report.error.path, ['cursor'])
  assert.deepEqual(location.source, ['snapshot', 'cursor'])
  assert.equal(yaml.slice(location.start.offset, location.end.offset), '77')
  const outer = scene(JSON.stringify({ ...saved, revision: 0 }))
  if (outer.ok) assert.fail()
  assert.deepEqual(outer.locations[0].source, ['revision'])
})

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
  const source = JSON.parse(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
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
