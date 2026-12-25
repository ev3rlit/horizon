import assert from 'node:assert/strict'
import { createRef } from 'react'
import test from 'node:test'
import { stringify, parse } from 'yaml'
import { compilePlayhead, keyframe, playhead, playWhen, track } from '../packages/engine/src/animation'
import { at, compileGame, game, ref, seconds, type Result } from '../packages/engine/src/composition'
import { animate, convert, reframe } from '../packages/engine/src/signals'
import { quantity } from '../packages/engine/src/units'
import { Screen, stateValue, uiSchema } from '../packages/engine/src/ui'
import { evaluate } from '../packages/engine/src/time'
import boreal from '../examples/studio/works/01-boreal'
import { Panel, Icon, Text, Button, gameRoot, type WidgetHandle } from '../packages/game-ui/src/react'

const head = compilePlayhead(playhead('Hand', playWhen(at(seconds(0)))))
const gamePlan = compileGame(game(head.entity))
const degrees = animate(
  track('deg', keyframe(seconds(0), quantity('deg', -90)), keyframe(seconds(1), quantity('deg', 90))),
  head.time,
)
const radians = convert(degrees, 'rad')
const path = 'M12 2V22M5 10L12 2L19 10'
const frame = evaluate(boreal, 0)
function dial(rotation: unknown) {
  return [{ kind: 'panel', id: 'Dial', children: [{ kind: 'icon', id: 'hand', path, rotation }] }]
}
function problem(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), result.error)
  return result.error
}
test('TSX, JSON and YAML share one angular display transform, sampling the ECS once and leaving layout and React intact', () => {
  const run = gamePlan.create()
  let paints = 0
  const ui = new Screen({
    game: gamePlan,
    paint() {
      paints++
    },
  })
  const root = gameRoot(ui)
  root.render(
    <Panel id="Dial">
      <Icon id="hand" rotation={degrees} path={path} />
      <Icon id="needle" rotation={radians} path={path} />
      <Icon id="fixed" rotation={quantity('deg', 45)} path={path} />
      <Text id="time" value={stateValue(ref('Hand', 'elapsed'))} />
      <Button id="start" command="start" label="Start" />
    </Panel>,
  )
  assert.equal(root.commits, 1)
  const views = [ui]
  for (const copy of [
    JSON.parse(JSON.stringify(ui.tree)),
    parse(stringify(ui.tree, { aliasDuplicateObjects: false })),
  ]) {
    const view = new Screen({ game: gamePlan })
    assert.equal(view.tryCommit(copy).ok, true)
    views.push(view)
  }
  const rect = ui.item('hand')!.rect
  const button = ui.item('start')!.rect
  assert.equal(ui.item('fixed')!.radians, Math.PI / 4)
  let reads = 0
  for (let tick = 0; tick <= 12; tick++) {
    run.advanceToTick(tick * 125000)
    const before = run.snapshot()
    const n = tick / 8
    const angle = (Math.min(1, n) - 0.5) * Math.PI
    ui.present(frame, {
      read(r) {
        reads++
        return run.read(r)
      },
    })
    assert.equal(reads, tick + 1)
    const count = paints
    assert.equal(ui.tryPresent(frame, run).ok, true)
    assert.equal(paints, count)
    views[1].present(frame, run)
    views[2].present(frame, { 'Hand.elapsed': n })
    for (const view of views) {
      assert.ok(Math.abs(view.item('hand')!.radians! - angle) < 1e-12)
      assert.ok(Math.abs(view.item('needle')!.radians! - angle) < 1e-12)
      assert.equal(view.item('time')!.text, String(Math.round(n * 100) / 100))
      assert.equal(view.hit(button.x + 5, button.y + 1), 'start')
      assert.deepEqual(view.items, ui.items)
    }
    assert.equal(rect, ui.item('hand')!.rect)
    assert.deepEqual(run.snapshot(), before)
  }
  assert.equal(root.commits, 1)
  root.dispose()
  assert.equal(ui.items.length, 0)
  run.dispose()
})

test('Commit checks angular units, coordinate space, and output contracts before replacing a working screen', () => {
  const plain = new Screen()
  plain.commit(dial(quantity('rad', Math.PI)))
  assert.equal(plain.item('hand')!.radians, Math.PI)
  const first = plain.tree
  assert.equal(uiSchema.safeParse(dial(quantity('m', 5))).success, false)
  assert.equal(uiSchema.safeParse(dial(45)).success, false)
  problem(plain.tryCommit(dial(degrees)), 'ui.gameRequired')
  assert.equal(plain.tree, first)
  const ui = new Screen({ game: gamePlan })
  ui.commit(dial(degrees))
  const tree = ui.tree
  const prefix = [0, 'children', 0, 'rotation']
  const unit = problem(ui.tryCommit(dial(head.time)), 'unit.conversion')
  assert.deepEqual(unit.path, [...prefix, 'source', 'range', 'unit'])
  const space = problem(
    ui.tryCommit(dial(reframe(degrees, 'scalar', 'World', quantity('deg', 0)))),
    'signal.space',
  )
  assert.deepEqual(space.path, [...prefix, 'steps', 1, 'to'])
  const wrong = JSON.parse(JSON.stringify(degrees))
  wrong.source.ref.entity = 'Absent'
  assert.deepEqual(problem(ui.tryCommit(dial(wrong)), 'signal.reference').path, [
    ...prefix,
    'source',
    'ref',
  ])
  assert.equal(ui.tree, tree)
  if (false) {
    // @ts-expect-error Duration and angle are different units.
    const time = <Icon path={path} rotation={head.time} />
    // @ts-expect-error A bare number has no angular unit.
    const n = <Icon path={path} rotation={0.5} />
    void [time, n]
  }
})
test('A bad source rejects the complete picture, retaining draw values, layout and input; later readings recover', () => {
  let paints = 0
  const ui = new Screen({
    game: gamePlan,
    paint() {
      paints++
    },
  })
  const root = gameRoot(ui)
  root.render(
    <Panel id="Clock">
      <Text id="watch" value={stateValue(ref('Hand', 'playing'))} />
      <Icon id="hand" path={path} rotation={degrees} />
      <Button id="go" label="go" command="go" />
    </Panel>,
  )
  ui.present(frame, { 'Hand.playing': 1, 'Hand.elapsed': 0.25 })
  const old = paints
  const values = structuredClone(ui.items)
  const broken = problem(
    ui.tryPresent(frame, { 'Hand.playing': 0, 'Hand.elapsed': -1 }),
    'signal.outOfRange',
  )
  assert.deepEqual(broken.path, [0, 'children', 1, 'rotation', 'source'])
  const unavailable = problem(
    ui.tryPresent(frame, {
      read() {
        throw new Error('gone')
      },
    }),
    'observation.read',
  )
  assert.equal(unavailable.cause?.message, 'gone')
  assert.deepEqual(ui.items, values)
  assert.equal(paints, old)
  assert.equal(ui.press('go'), true)
  ui.resize(820, 520)
  assert.equal(ui.item('watch')!.text, '1')
  assert.equal(ui.item('hand')!.radians, -Math.PI / 4)
  ui.present(frame, { 'Hand.playing': 0, 'Hand.elapsed': 0.5 })
  assert.equal(ui.item('watch')!.text, '0')
  assert.equal(ui.item('hand')!.radians, 0)
  root.dispose()
})
test('A host paint error reports that display values were committed, without re-reading the game', () => {
  let fail = false,
    reads = 0
  const ui = new Screen({
    game: gamePlan,
    paint() {
      if (fail) throw new Error('surface')
    },
  })
  ui.commit(dial(degrees))
  fail = true
  const error = problem(
    ui.tryPresent(frame, {
      read() {
        reads++
        return 0.75
      },
    }),
    'ui.paint',
  )
  assert.equal(error.phase, 'effect')
  assert.equal(error.context.committed, true)
  assert.equal(error.cause?.message, 'surface')
  assert.equal(reads, 1)
  assert.equal(ui.item('hand')!.radians, Math.PI / 4)
  fail = false
  ui.invalidate()
  assert.equal(reads, 1)
})

test('A data frame can precede mounting or revealing a binding. Missing samples at initial layout are neutral', () => {
  const ui = new Screen({ game: gamePlan })
  const label = [
    {
      kind: 'panel',
      id: 'Panel',
      children: [{ kind: 'text', id: 'time', value: stateValue(ref('Hand', 'elapsed')) }],
    },
  ]
  ui.commit(label)
  assert.ok(ui.tryCommit(dial(degrees)).ok)
  assert.equal(ui.item('hand')!.radians, 0)
  ui.clear()
  ui.present(frame, { 'Hand.elapsed': 0.75 })
  ui.commit(label)
  assert.equal(ui.item('time')!.text, '0.75')
  ui.commit([{ kind: 'panel', id: 'Blank', children: [] }])
  ui.commit(dial(degrees))
  assert.equal(ui.item('hand')!.radians, Math.PI / 4)
  ui.clear()
  ui.commit(label)
  assert.equal(ui.item('time')!.text, '—')
})

test('A React commit remains addressable when the host cannot paint it. A redraw never repeats a command', () => {
  let unavailable = true
  const commands: string[] = []
  const ui = new Screen({
    command: (id) => commands.push(id),
    paint() {
      if (unavailable) throw new Error('unavailable')
    },
  })
  const codes: string[] = []
  const root = gameRoot(ui, { onError: (e) => codes.push(e.code) })
  const play = createRef<WidgetHandle>()
  root.render(
    <Panel id="main">
      <Button ref={play} id="play" label="Play" command="play" />
    </Panel>,
  )
  assert.deepEqual(codes, ['ui.paint'])
  assert.equal(root.commits, 1)
  assert.ok(ui.press('play'))
  unavailable = false
  ui.invalidate()
  assert.equal(play.current?.rect, ui.item('play')!.rect)
  assert.equal(play.current?.focus(), true)
  assert.deepEqual(commands, ['play'])
  root.dispose()
})

test('A host frame read error cannot leave earlier screen bindings half updated', () => {
  const ui = new Screen()
  const root = gameRoot(ui)
  root.render(
    <Panel id="room">
      <Text id="count" value={stateValue(ref('Stats', 'n'))} />
      <Text id="clouds" value={{ kind: 'frame', path: 'environment.clouds' }} />
    </Panel>,
  )
  ui.present(frame, { 'Stats.n': 2 })
  const previous = structuredClone(ui.items)
  const bad = {
    ...frame,
    get environment(): typeof frame.environment {
      throw new Error('frame source failed')
    },
  }
  const issue = problem(ui.tryPresent(bad, { 'Stats.n': 5 }), 'observation.read')
  assert.deepEqual(issue.path, [0, 'children', 1, 'value'])
  assert.equal(issue.cause?.message, 'frame source failed')
  assert.deepEqual(ui.items, previous)
  ui.resize(1000, 700)
  assert.equal(ui.item('count')!.text, '2')
  root.dispose()
})
