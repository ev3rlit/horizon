import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compilePlayhead, marker, playhead, playWhen } from '../../../src/engine/animation/index.js'
import { at, compileGame, emit, game, gameTick, seconds } from '../../../src/engine/composition/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, root } from './process.js'

const initial = parse(readFileSync(root + 'packages/cli/examples/lift.playhead.yaml', 'utf8'))
const bell = marker(seconds(0.5), emit('bell', gameTick()))
const door = marker(seconds(0.75), emit('open', gameTick()))
const lift = playhead(initial, bell, door)
const raw = JSON.stringify(lift)
const emitFeature = ['compile', 'playhead', '--stdin', '--emit', 'feature']

test('exporting a local clock as a reusable feature preserves every marker and its execution order', () => {
  assert.deepEqual(
    parse(readFileSync(root + 'packages/cli/examples/arrival.playhead.yaml', 'utf8')),
    lift,
  )
  const part = cli(emitFeature, 0, raw).value
  const { id, controls, markers } = lift
  assert.deepEqual(part, gameFeatures.use('playhead', { id, controls, markers }))
  const result = cli(
    ['simulate', 'game', '--stdin', '--tick', '1250000'],
    0,
    JSON.stringify({ version: 1, compose: [part] }),
  ).value
  assert.deepEqual(
    result.outputs.map(({ name, value }: { name: string; value: number }) => [name, value]),
    [
      ['bell', 1000000],
      ['open', 1250000],
    ],
  )
  const direct = cli(['simulate', 'playhead', '--stdin', '--tick', '1250000'], 0, raw).value
  assert.deepEqual(direct.state, result.state)
  assert.deepEqual(direct.outputs, result.outputs)
})

test('the source review retains marker indices, local positions, scheduled ticks and the last eight actual deliveries', () => {
  const check = (text: string, through: number) => {
    const review = reviewSource({ name: '-', format: 'json', text, through })
    if (!review.ok) assert.fail(JSON.stringify(review.error))
    const { ok: _, ...expected } = review
    const result = cli(
      ['preview', 'source', '--stdin', '--input-format', 'json', '--at', String(through)],
      0,
      text,
    ).value
    assert.deepEqual(result, expected)
    const state = result.playhead?.state
    assert.ok(state?.recent)
    return { outputs: result.outputs, state: { ...state, recent: state.recent } }
  }
  assert.deepEqual(cli(['validate', 'source', '--stdin'], 0, raw).value.playhead, {
    id: 'Lift',
    controls: 5,
    markers: 2,
  })
  assert.deepEqual(check(raw, 0.5).state, { position: 250000, playing: false, recent: [] })
  assert.deepEqual(check(raw, 0.875).state.nextMarker, {
    index: 0,
    position: 500000,
    tick: 1000000,
  })
  const arrived = check(raw, 1).state
  assert.deepEqual(arrived.nextMarker, { index: 1, position: 750000, tick: 1250000 })
  assert.equal(arrived.recent[0].name, 'bell')
  const repeated = playhead(
    'Chime',
    playWhen(at(seconds(0))),
    Array.from({ length: 10 }, (_, i) => marker(seconds(0.1), emit('note', i))),
  )
  const notes = check(JSON.stringify(repeated), 0.1)
  assert.equal(notes.outputs, 10)
  assert.deepEqual(
    notes.state.recent.map((e: { value: number }) => e.value),
    [2, 3, 4, 5, 6, 7, 8, 9],
  )
  assert.ok(!('nextMarker' in notes.state))
})

test('the queue retains engine order across pauses, tied markers and dispatch', () => {
  const same = playhead(lift, marker(seconds(0.5), emit('echo', gameTick())))
  const run = compileGame(game(compilePlayhead(same).entity)).create()
  try {
    for (const n of [0, 250000, 875000, 1000000, 1250000]) {
      run.advanceToTick(n)
      const queue = run.timerQueue()
      assert.ok(queue.ok)
      const page = cli(['get', 'timers', '--stdin', '--tick', String(n)], 0, JSON.stringify(same)).value
      assert.deepEqual(
        page.items.map(({ rule, due }: { rule: string; due: number }) => ({ rule, due })),
        queue.value,
      )
      assert.equal(page.matched, queue.value.length)
    }
  } finally {
    run.dispose()
  }
})
