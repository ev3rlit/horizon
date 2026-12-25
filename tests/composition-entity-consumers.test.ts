import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  above,
  changed,
  compileGame,
  component,
  deadline,
  defineFeature,
  entity,
  event,
  expandGame,
  frequency,
  game,
  ref,
  set,
  when,
} from '../packages/engine/src/composition/index.js'
import { compilePlayhead, playhead, playWhen, stopWhen } from '../packages/engine/src/animation/index.js'
import { sphere, sweep } from '../packages/engine/src/domains/index.js'
import {
  chunk,
  compileStreaming,
  compileStreamingResult,
  grid,
  meters,
  streaming,
} from '../packages/engine/src/streaming/index.js'
import { memoryStore } from '../packages/engine/src/persistence/index.js'
import {
  needs,
  plugin,
  plugins,
  provides,
  reads,
  registry,
  writes,
} from '../packages/engine/src/plugins/index.js'
import {
  bind,
  cadence,
  compileSignals,
  compileSignalsResult,
  expose,
  inlet,
  signal,
  signals,
} from '../packages/engine/src/signals/index.js'
import { normalized, range } from '../packages/engine/src/units/index.js'

test('signals preserve independent inherited field addresses, ranges and read-only status', () => {
  const clock = cadence('tick', frequency(2))
  const Resource = component('Level', {
    type: 'struct',
    fields: {
      base: { type: 'number', default: 0.8, min: 0, max: 1 },
      current: { type: 'number', default: 0.5, min: 0, max: 1 },
      locked: { type: 'number', default: 0.1, immutable: true },
      ratio: { type: 'number', computed: ref('Level', ['current']) },
    },
  })
  const Meter = entity('Meter', Resource)
  const analog = expose(
    entity('Sensor', component('Signal', { type: 'number', default: 0.9 })),
    signal(ref('Sensor', 'Signal'), normalized(), clock),
  )
  const source = game(entity('A', Meter), entity('B', Meter), entity('C', analog))
  const route = (name: string, to: string) =>
    bind(
      inlet(ref('B', 'Level', to), normalized(), clock),
      signal(ref('A', 'Level', name), normalized(), clock),
    )
  const program = compileSignals(
    signals('Bridge', source, route('current', 'base'), route('base', 'current')),
  )
  const run = program.game.create()
  run.advanceTo(1)
  assert.deepEqual(
    program.links.map((link) => [link.source, link.target]),
    [
      ['A.Level.current', 'B.Level.base'],
      ['A.Level.base', 'B.Level.current'],
    ],
  )
  assert.equal(run.read(ref('B', 'Level', 'ratio')), 0.8)
  assert.equal(run.read(ref('B', 'Level', 'base')), 0.5)
  for (const field of ['locked', 'ratio']) {
    const bad = compileSignalsResult(signals('Bridge', source, route('current', field)))
    assert.ok(!bad.ok && bad.error.code === 'signal.readOnly')
  }
  const mismatch = bind(
    inlet(ref('B', 'Level', 'base'), range('m', 0, 1), clock),
    signal(ref('C', 'Signal'), range('m', 0, 1), clock),
  )
  const refused = compileSignalsResult(signals('Bridge', source, mismatch))
  assert.ok(!refused.ok && refused.error.code === 'unit.mismatch')
})

test('features declare dependencies embedded in types, computed fields and conditions before expansion', () => {
  const activation = { version: 1, compose: [{ use: 'meter', options: {} }] }
  for (const completeGame of [true, false]) {
    const Meter = entity(
      'Meter',
      component('Meter', {
        type: 'struct',
        fields: {
          fraction: { type: 'number', computed: ref('Input', ['level']) },
        },
        constraints: [above(ref('Limit'), 0)],
      }),
    )
    const model = defineFeature(z.strictObject({}), () =>
      completeGame ? game(entity('Display', Meter)) : Meter,
    )
    const select = (...permissions: ReturnType<typeof reads>[]) =>
      registry(plugin('panel', 1, provides('meter', model, permissions))).link(
        plugins(needs('panel', 1)),
      ).features
    for (const [expected, perms] of [
      ['Meter', []],
      ['Input', [writes('Meter')]],
      ['Limit', [writes('Meter'), reads('Input')]],
    ] as const) {
      const result = select(...perms).expandResult(activation)
      assert.ok(!result.ok && result.error.cause?.code === 'plugin.access', expected)
      assert.equal(result.error.cause.context.name, expected)
    }
    assert.ok(expandGame(select(writes('Meter'), reads('Input', 'Limit')), activation).entities.length)
  }
})

test('change and deadline consumers distinguish sibling field addresses on the same entity', () => {
  const current = ref('Rowan', 'Health', 'current'),
    maximum = ref('Rowan', 'Health', 'maximum')
  const Health = component('Health', {
    type: 'struct',
    fields: {
      current: { type: 'integer', default: 10 },
      maximum: { type: 'integer', default: 20 },
    },
  })
  const Rowan = entity(
    'Rowan',
    Health,
    when(event('hit'), set(current, 9)),
    when(event('grow'), set(maximum, 21)),
  )
  function control(trigger: typeof changed | typeof deadline) {
    return compilePlayhead(playhead('Feedback', playWhen(trigger(current)), stopWhen(trigger(maximum))))
      .entity
  }
  const playing = ref('Feedback', 'playing')
  const run = compileGame(game(Rowan, control(changed))).create()
  run.send('hit')
  assert.equal(run.read(playing), 1)
  run.send('grow')
  assert.equal(run.read(playing), 0)
  const timed = compileGame(game(Rowan, control(deadline))).create()
  timed.advanceToTick(10)
  assert.equal(timed.read(playing), 1)
  timed.advanceToTick(20)
  assert.equal(timed.read(playing), 0)
})

test('a spatial consumer links bounded numeric leaves and rejects an unbounded sibling', async () => {
  const Position = component('Position', {
    type: 'struct',
    fields: {
      x: { type: 'number', min: 0, max: 10, default: 2 },
      y: { type: 'number', default: 1 },
      z: { type: 'number', default: 3 },
    },
  })
  const model = game(entity('Rowan', entity('Member', Position)))
  const axis = (name: string) => ref('Rowan', 'Position', name)
  const world = (name: string) =>
    streaming(
      'Region',
      grid(meters(10)),
      chunk('village', 0, 0, model, sphere('Rowan', [axis(name), axis('y'), 3], 0.5)),
    )
  const run = compileStreaming(world('x')).open(memoryStore())
  assert.ok((await run.focus(0, 0)).ok)
  const result = run.probe(sweep('arrive', 'hit', { from: [0, 1, 3], to: [4, 1, 3] }))
  assert.ok(result.ok && result.value?.entity === 'Rowan' && result.value.fraction === 0.375)
  const unbounded = compileStreamingResult(world('z'))
  assert.ok(!unbounded.ok && unbounded.error.code === 'stream.unbounded')
})
