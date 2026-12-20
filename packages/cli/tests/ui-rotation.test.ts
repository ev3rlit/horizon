import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { compilePlayhead, track, keyframe } from '../../../src/engine/animation/index.js'
import {
  compileGame,
  game,
  seconds,
  ref,
  entity,
  derive,
  gameTime,
} from '../../../src/engine/composition/index.js'
import { animate, reframe, signal, expose } from '../../../src/engine/signals/index.js'
import { quantity, range } from '../../../src/engine/units/index.js'
import { Screen } from '../../../src/engine/ui/index.js'
import { defineWorld } from '../../../src/engine/world.js'
import { evaluate } from '../../../src/engine/time.js'
import { processRun, root } from './process.js'
import { project } from './sessions.js'

const load = (file: string) => parse(readFileSync(join(root, 'packages/cli/examples', file), 'utf8'))
const json = (value: unknown) => JSON.stringify(value)
const clock = compilePlayhead(load('arrival.playhead.yaml'))
const plan = compileGame(game(clock.entity))
const terrain = load('starter.world.json')
const scene = defineWorld({ ...terrain, simulation: { game: plan.ir, bindings: [] } })
const pitch = track(
  'deg',
  keyframe(seconds(0), quantity('deg', -20)),
  keyframe(seconds(0.5), quantity('deg', 30)),
)
const rotation = animate(pitch, clock.time)
const anglePath = [0, 'children', 0, 'children', 0, 'rotation']
function dial(motion?: unknown) {
  const tree = load('lift.ui.yaml')
  if (motion !== undefined) tree[0].children[0].children[0].rotation = motion
  return tree
}
const show = ['inspect', 'ui', '-f', 'panel.json', '--world']
const node = (items: { id?: string; radians?: number; text?: string }[], id: string) =>
  items.find((item) => item.id === id)!

test('fixed rotations bind in a private screen without a game, and plain icons stay unchanged', async (t) => {
  const { call } = await project(t)
  const read = (v?: unknown) => call(['inspect', 'ui', '--stdin'], 0, json(dial(v))).value
  const plain = read()
  const fixed = read(quantity('deg', 45))
  assert.deepEqual(fixed.unbound, ['Lift.elapsed'])
  assert.equal(node(fixed.items, 'needle').radians, Math.PI / 4)
  assert.ok(!Object.hasOwn(node(plain.items, 'needle'), 'radians'))
  assert.deepEqual(
    plain.items.map((i: { rect: unknown }) => i.rect),
    fixed.items.map((i: { rect: unknown }) => i.rect),
  )
  const unlinked = call(['inspect', 'ui', '--stdin'], 1, json(dial(rotation)))
  assert.equal(unlinked.error.code, 'ui.gameRequired')
  assert.deepEqual(unlinked.locations[0].source, anglePath)
})

test('angles, text and button commands are read from one committed frame, including session playback', async (t) => {
  const { call, dir, session, content } = await project(t)
  const data = json(dial(rotation))
  await writeFile(join(dir, 'panel.json'), data)
  await writeFile(join(dir, 'game.json'), json(scene))
  await writeFile(join(dir, 'terrain.json'), json(terrain))
  const screen = new Screen({ game: plan })
  const sim = plan.create()
  try {
    screen.commit(dial(rotation))
    for (const [at, deg] of [
      [0, -20],
      [0.5, 5],
      [1, 30],
    ] as const) {
      sim.advanceTo(at)
      screen.present(evaluate(scene, at), sim)
      const reading = call([...show, 'game.json', '--at', at + 's', '--read-only']).value
      assert.deepEqual(reading.unbound, [])
      assert.equal(node(reading.items, 'position').text, screen.item('position')!.text)
      const angle = node(reading.items, 'needle').radians!
      assert.equal(angle, screen.item('needle')!.radians)
      assert.ok(Math.abs(angle - (deg * Math.PI) / 180) < 1e-12)
    }
  } finally {
    screen.clear()
    sim.dispose()
  }
  const created = call(
    ['create', 'session', 'summit', '--stdin', '--tick', '1000000'],
    0,
    json(clock.ir),
  ).value
  const before = await content()
  const actions = json([
    { kind: 'key', code: 'Tab' },
    { kind: 'key', code: 'Enter' },
  ])
  const simulated = call(
    ['simulate', ...show.slice(1), 'terrain.json', ...session, '--actions', '-'],
    0,
    actions,
  ).value
  assert.equal(simulated.session.revision, created.revision)
  assert.equal(simulated.at, 1)
  assert.deepEqual(simulated.commands, ['lift.reset'])
  assert.equal(node(simulated.items, 'needle').radians, Math.PI / 6)
  assert.equal(await content(), before)
  assert.equal(readFileSync(join(dir, 'panel.json'), 'utf8'), data)
})

test('disabled simulations cannot supply a clock, and a failing live value points inside the UI signal', async (t) => {
  const { call, dir } = await project(t)
  const angle = signal(ref('Dial', 'position'), range('deg', 0, 1), 'simulation')
  const source = game(expose(entity('Dial', derive('position', gameTime())), angle))
  const screen = JSON.stringify(dial(angle), null, 2)
  await writeFile(join(dir, 'panel.json'), screen)
  const inspect = (enabled: boolean, at: string) =>
    call(
      [...show, '-', '--at', at],
      1,
      json({ ...terrain, simulation: { game: source, bindings: [], enabled } }),
    )
  assert.equal(inspect(false, '0.5s').error.code, 'ui.gameRequired')
  const failure = inspect(true, '1.2s')
  assert.equal(failure.error.code, 'signal.outOfRange')
  assert.equal(failure.error.phase, 'runtime')
  const [where] = failure.locations
  assert.equal(where.file, 'panel.json')
  assert.deepEqual(where.source, [...anglePath, 'source'])
  assert.deepEqual(JSON.parse(screen.slice(where.start.offset, where.end.offset)), angle.source)
  assert.equal(readFileSync(join(dir, 'panel.json'), 'utf8'), screen)
})
test('the engine checks linked rotations during authoring and traces an overlaid angle to its original file', async (t) => {
  const { call, dir, flags } = await project(t)
  const write = (name: string, data: unknown) => writeFile(join(dir, name), json(data))
  await write('panel.json', dial())
  await write('clock.json', clock.ir)
  const connect = ['connect', 'ui', 'needle', '-f', 'panel.json', '--rotation', '-']
  const linked = [...connect, '--game', 'clock.json']
  const fixed = call([...connect, '--motion', 'essential'], 0, json(quantity('rad', 1))).value
  assert.equal(fixed[0].children[0].children[0].motion, 'essential')
  assert.equal(fixed[0].children[0].children[0].rotation.value, 1)
  const raw = processRun([...linked, ...flags, '--pass-through'], json(rotation))
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), dial(rotation))
  const check = ['validate', 'ui', '--stdin', '--game', 'clock.json']
  assert.equal(call(check, 0, raw.stdout).value.linked, true)
  assert.equal(call(connect, 1, json(rotation)).error.code, 'ui.gameRequired')
  assert.equal(
    call(['connect', 'ui', 'reset', '-f', 'panel.json', '--rotation', '-'], 1, json(rotation)).error
      .code,
    'ui.icon',
  )
  assert.equal(
    call(['connect', 'ui', 'unknown', '-f', 'panel.json', '--rotation', '-'], 1, json(rotation)).error
      .code,
    'ui.missing',
  )
  const badSpace = reframe(rotation, 'scalar', 'World', quantity('deg', 0))
  for (const [input, code, origin] of [
    [clock.time, 'unit.conversion', ['source', 'range', 'unit']],
    [badSpace, 'signal.space', ['steps', 1, 'to']],
  ] as const) {
    const result = call(linked, 1, json(input))
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, [...anglePath, ...origin])
    assert.deepEqual(result.locations[0].source, origin)
    assert.equal(result.locations[0].file, '-')
    const invalid = call(check, 1, json(dial(input)))
    assert.deepEqual(invalid.locations[0].source, [...anglePath, ...origin])
  }
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'panel.json'), 'utf8')), dial())
  const complete = processRun(['complete', ...flags, '--', 'connect', 'ui', '-f', 'panel.json', 'n'])
  assert.equal(complete.stdout, 'needle\n')
})
