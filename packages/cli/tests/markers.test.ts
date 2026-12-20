import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compilePlayhead,
  compilePlayheadResult,
  marker,
  playhead,
  stopWhen,
} from '../../../src/engine/animation/index.js'
import {
  compileGame,
  emit,
  event,
  game,
  gameTick,
  seconds,
  set,
  wait,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const folder = 'packages/cli/examples/'
const lift = folder + 'lift.playhead.yaml'
const arrival = folder + 'arrival.playhead.yaml'
const schedule = folder + 'lift.controls.json'
const initial = parse(readFileSync(root + lift, 'utf8'))
const bell = marker(seconds(0.5), emit('bell', gameTick()))
const door = marker(seconds(0.75), emit('open', gameTick()))
const marked = playhead(initial, bell, door)
const json = (v: unknown) => JSON.stringify(v)
const compose = ['compose', 'playhead', '-f', lift, '--markers', '-']
const inspect = ['inspect', 'marker']
const create = ['create', 'marker', '--at', '500ms', '--stdin']
const extract = ['export', 'marker']
test('effects become markers; single and ordered additions preserve controls and re-export the exact effect list', async (t) => {
  const pulse = processRun([...create, '--pass-through'], json(bell.effects[0]))
  assert.equal(pulse.status, 0, pulse.stdout + pulse.stderr)
  assert.deepEqual(JSON.parse(pulse.stdout), bell)
  assert.deepEqual(cli(compose, 0, json([bell, door])).value, marked)
  assert.deepEqual(cli(['get', 'markers', '-f', arrival]).value, [bell, door])
  assert.deepEqual(cli(['get', 'markers', '-f', lift]).value, [])
  assert.deepEqual(cli([...extract, '1', '-f', arrival]).value, door)
  assert.deepEqual(cli([...extract, '0', '-f', arrival, '--emit', 'effects']).value, bell.effects)
  const { call, dir } = await project(t)
  const last = stopWhen(event('finish'))
  await writeFile(join(dir, 'mark.yaml'), stringify(bell))
  await writeFile(join(dir, 'last.json'), json(last))
  const command = [
    'create',
    'playhead',
    'Lift',
    '--stdin',
    '--with',
    'last.json',
    '--markers',
    'mark.yaml',
  ]
  const built = call(command, 0, json(initial.controls)).value
  assert.deepEqual(built, playhead(initial, last, bell))
  const extra = [wait(seconds(0.01)), emit('echo', 1)]
  await writeFile(join(dir, 'echo.json'), json(extra))
  const combined = call(['compose', 'marker', '-f', 'mark.yaml', '--with', 'echo.json']).value
  assert.deepEqual(combined, marker(bell.at, bell.effects, extra))
  const completion = processRun(['complete', '--', 'export', 'marker', '-f', arrival, ''])
  assert.equal(completion.stdout, '0\n1\n')
})

test('inspect a named index by its generated rule path, including pending, paused, fired and rearmed markers', async () => {
  const registry = createRegistry()
  const run = compileGame(game(compilePlayhead(marked).entity)).create()
  try {
    for (const [n, expected] of [
      [0, 500000],
      [250000, null],
      [875000, 1000000],
      [1000000, null],
    ] as const) {
      run.advanceToTick(n)
      const args = [
        ...inspect,
        '0',
        '-f',
        arrival,
        '--tick',
        String(n),
        '--read-only',
        '--request-id',
        'lift',
      ]
      const call = cli(args)
      assert.deepEqual(
        await execute(
          parseArgv(args, registry, 'lift').command,
          { ...localEnvironment(root), project: '.' },
          registry,
        ),
        call,
      )
      const queue = run.timerQueue()
      assert.ok(queue.ok)
      assert.deepEqual(call.value, {
        tick: n,
        position: run.inspect().values['Lift.position'],
        index: 0,
        marker: bell,
        rule: 'Lift#marker_0',
        due: expected,
      })
      assert.equal(queue.value.find((r) => r.rule === call.value.rule)?.due ?? null, expected)
    }
    const after = cli([...inspect, '0', '-f', arrival, '--replay', schedule, '--at', '1.5s']).value
    assert.equal(after.position, 375000)
    assert.equal(after.due, 1625000)
  } finally {
    run.dispose()
  }
})

test('invalid clock writes and submicrosecond marker times point back to the appended document', async (t) => {
  const { call, dir } = await project(t)
  const stop = stopWhen(event('halt'))
  await writeFile(join(dir, 'current.json'), json(marked))
  await writeFile(join(dir, 'stop.json'), json(stop))
  const cmd = ['compose', 'playhead', '-f', 'current.json', '--with', 'stop.json', '--markers', '-']
  const invalid = [
    marker(seconds(0.25), set('playing', 0)),
    marker(seconds(0), emit('now', 1)),
    marker(seconds(0.0000005), emit('early', 2)),
  ]
  for (const row of invalid) {
    const items = [bell, row]
    const check = compilePlayheadResult(playhead(marked, stop, items))
    assert.ok(!check.ok)
    const result = call(cmd, 1, stringify(items))
    assert.deepEqual(result.error, check.error)
    assert.equal(result.error.path[1], 3)
    assert.equal(result.locations[0].file, '-')
    assert.deepEqual(result.locations[0].source, [1, ...check.error.path.slice(2)])
  }
  const plain = call(cmd, 1, stringify(invalid[0]))
  assert.equal(plain.error.code, 'animation.clockWrite')
  assert.deepEqual(plain.locations[0].source, ['effects', 0, 'target'])
  await writeFile(join(dir, 'mark.yaml'), stringify(bell))
  const conflict = call(
    ['compose', 'playhead', '-f', 'current.json', '--with', '-', '--markers', 'mark.yaml'],
    1,
    json(initial.controls[0]),
  )
  assert.equal(conflict.error.code, 'animation.controlConflict')
  assert.equal(conflict.locations[0].file, '-')
  assert.deepEqual(conflict.locations[0].source, ['trigger', 'time'])
})

test('missing indices, invalid effects, ambiguous sources and an empty append are rejected before execution', () => {
  for (const command of [extract, inspect]) {
    assert.equal(cli([...command, '2', '-f', arrival], 1).error.code, 'marker.missing')
    assert.equal(cli([...command, '01', '-f', arrival], 1).error.code, 'schema.invalid')
  }
  assert.equal(cli(['compose', 'playhead', '-f', lift], 1).error.code, 'input.required')
  assert.equal(cli([...compose, '--with', '-'], 1).error.code, 'input.conflict')
  assert.equal(
    cli([...inspect, '0', '-f', arrival, '--tick', '0', '--at', '1s'], 1).error.code,
    'input.conflict',
  )
  assert.equal(cli(create, 1, '[]').error.code, 'schema.invalid')
  assert.equal(
    cli(['create', 'marker', '--at', '-1s', '--stdin'], 1, json(bell.effects)).error.code,
    'time.invalid',
  )
  const problem = cli(compose, 1, json([{ ...door, effects: [{ kind: 'unsafe' }] }]))
  assert.equal(problem.locations[0].file, '-')
  assert.deepEqual(problem.locations[0].source.slice(0, 2), [0, 'effects'])
})
