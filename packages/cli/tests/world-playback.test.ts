import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  at,
  compileGame,
  component,
  cue,
  emit,
  entity,
  event,
  fail,
  frequency,
  game,
  increment,
  onError,
  recover,
  reject,
  seconds,
  timeline,
  when,
} from '../../../src/engine/composition/index.js'
import { defineWorld } from '../../../src/engine/world.js'
import { cli, root } from './process.js'

const base = JSON.parse(readFileSync(root + 'packages/cli/examples/starter.world.json', 'utf8'))
const inputs = [
  cue(seconds(0), 'closed'),
  cue(seconds(0), 'load'),
  cue(seconds(1), 'closed'),
  cue(seconds(1), 'load'),
]
const ir = game(
  entity(
    'Dock',
    component('stock', 0),
    when(event('closed'), reject('dock.closed')),
    when(event('load'), increment('stock', 1)),
  ),
)
const world = defineWorld({ ...base, simulation: { game: ir, inputs, bindings: [] } })
const args = ['world', '--stdin', '--at', '1s']
test('headless runtime continues only consumed inputs and shows the same errors and source spans as the timeline', () => {
  const prior = timeline(world.simulation!, world.seed)
  try {
    const text = JSON.stringify(world)
    const result = cli(['run', ...args], 0, text).value
    const source = prior.inspect(1)
    assert.deepEqual(result.simulation.diagnostics, source.diagnostics)
    assert.deepEqual(result.simulation.values, source.values)
    assert.equal(result.simulation.values['Dock.stock'], 2)
    assert.deepEqual(
      source.diagnostics.entries.map((entry) => [entry.tick, entry.handling, entry.error.code]),
      [
        [0, 'unhandled', 'dock.closed'],
        [1000000, 'unhandled', 'dock.closed'],
      ],
    )
    assert.equal(result.diagnosticLocations.length, 2)
    for (const [item] of result.diagnosticLocations) {
      assert.deepEqual(item.source, ['simulation', 'game', 'entities', 0, 'rules', 0, 'effects', 0])
      assert.equal(JSON.parse(text.slice(item.start.offset, item.end.offset)).code, 'dock.closed')
    }
    const project = { kind: 'everlight.cli-project', version: 1, id: 'cargo', base, parts: [ir, inputs] }
    const built = cli(['run', 'project', '--stdin', '--at', '1s'], 0, JSON.stringify(project)).value
    assert.deepEqual(built.simulation.diagnostics, source.diagnostics)
    assert.deepEqual(built.diagnosticLocations[0][0].source, [
      'parts',
      0,
      'entities',
      0,
      'rules',
      0,
      'effects',
      0,
    ])
  } finally {
    prior.dispose()
  }
})
test('simulate world remains strict with and without trace even when the first rejection has left the recent history', () => {
  const repeated = game(
    entity(
      'Dock',
      when(at(seconds(0)), fail('first.failed')),
      when(frequency(600), recover(reject('warning.handled'), onError('warning.handled', emit('ok')))),
    ),
  )
  const doc = defineWorld({ ...base, simulation: { game: repeated, bindings: [] } })
  const playback = timeline(doc.simulation!, doc.seed)
  try {
    const history = playback.inspect(1).diagnostics
    assert.equal(history.total, 601)
    assert.ok(history.omitted > 0)
    assert.ok(history.entries.every((entry) => entry.error.code === 'warning.handled'))
  } finally {
    playback.dispose()
  }
  for (const source of [world, doc]) {
    const run = compileGame(source.simulation!.game).prepare({
      seed: source.seed,
      inputs: source.simulation!.inputs,
    })
    try {
      const first = run.tryAdvanceTo(1)
      assert.ok(!first.ok)
      for (const flags of [[], ['--trace']]) {
        const r = cli(['simulate', ...args, ...flags], 1, JSON.stringify(source))
        assert.deepEqual(r.error, first.error)
        assert.deepEqual(r.locations[0].source.slice(0, 3), ['simulation', 'game', 'entities'])
      }
    } finally {
      run.dispose()
    }
  }
})
test('a handled outcome still yields a successful world preview and a committed runtime', () => {
  const handled = game(
    entity(
      'Dock',
      component('stock', 0),
      when(
        at(seconds(1)),
        recover(reject('dock.closed'), onError('dock.closed', increment('stock', 2))),
      ),
    ),
  )
  const text = JSON.stringify({ ...base, simulation: { game: handled, bindings: [] } })
  const run = cli(['run', ...args], 0, text).value
  for (const flags of [[], ['--trace']]) {
    const preview = cli(['simulate', ...args, ...flags], 0, text).value
    assert.equal(preview.simulation.values['Dock.stock'], 2)
    assert.deepEqual(preview.simulation.diagnostics, run.simulation.diagnostics)
    assert.equal(run.simulation.diagnostics.entries[0].handling, 'handled')
    if (flags.length) assert.deepEqual(preview.diagnosticLocations, run.diagnosticLocations)
  }
})
