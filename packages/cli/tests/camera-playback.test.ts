import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { defineWorld, FlyCamera, cameraAt } from '../../../src/engine/index.js'
import {
  at,
  component,
  emit,
  entity,
  game,
  increment,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { cli, root, processRun } from './process.js'
import { project } from './sessions.js'

const source = JSON.parse(readFileSync(root + 'packages/cli/examples/starter.world.json', 'utf8'))
const mark = { id: 'quay', label: '부두', frame: 24, eye: [5, 10, 5], target: [-2, 3, 4], fov: 43 }
const base = defineWorld({ ...source, bookmarks: [mark] })
const ir = game(
  entity(
    'Dock',
    component('stock', 0),
    when(at(seconds(1)), increment('stock', 2), emit('loaded')),
    when(at(seconds(2)), increment('stock', 1), emit('late')),
  ),
)
const world = defineWorld({ ...base, simulation: { game: ir, bindings: [] } })
const input = JSON.stringify(world)
const recipe = JSON.stringify({
  kind: 'everlight.cli-project',
  version: 1,
  id: 'dock',
  base,
  parts: [ir],
})
const saved = ['--bookmark', mark.id],
  frame = ['--frame', '24']
const pose = new FlyCamera(world.bookmarks![0]).pose()

test('seeking a frame or recalling a saved view delivers the same timed inputs and events exactly once', () => {
  const run = (...selector: string[]) => cli(['run', 'world', '--stdin', ...selector], 0, input).value
  const direct = run('--at', '1s')
  assert.deepEqual(run(...frame), direct)
  assert.deepEqual(direct.frame.pose, cameraAt(world.camera, 1))
  assert.deepEqual(
    direct.outputs.map((o: { name: string }) => o.name),
    ['loaded'],
  )
  assert.equal(direct.simulation.values['Dock.stock'], 2)
  const recalled = run(...saved)
  assert.deepEqual(recalled, { ...direct, frame: { ...direct.frame, pose } })
  assert.deepEqual(recalled.frame.pose, cli(['query', 'camera', '--stdin', ...saved], 0, input).value)
  const built = cli(['run', 'project', '--stdin', ...saved], 0, recipe).value
  assert.deepEqual(built, { ...recalled, name: 'dock' })
  assert.deepEqual(cli(['run', '--stdin', ...frame], 0, recipe).value, { ...direct, name: 'dock' })
  assert.equal(run().frame.t, 30)
})

test('simulation and replay verification accept the same camera selection and preserve their defaults', () => {
  const simulate = (...selector: string[]) =>
    cli(['simulate', 'world', '--trace', '--stdin', ...selector], 0, input).value
  const atOne = simulate('--at', '1s')
  assert.deepEqual(simulate(...frame), atOne)
  assert.deepEqual(simulate(...saved), { ...atOne, frame: { ...atOne.frame, pose } })
  assert.equal(simulate().frame.t, 0)
  const verified = cli(['test', 'world', '--stdin', '--at', '1s'], 0, input).value
  assert.equal(verified.through, 1)
  assert.deepEqual(cli(['test', 'project', '--stdin', ...saved], 0, recipe).value, verified)
  assert.deepEqual(cli(['test', 'world', '--stdin', ...frame], 0, input).value, verified)
  const short = structuredClone(source)
  short.camera.at(-1).at = 1.03
  const final = JSON.stringify(short)
  for (const verb of ['run', 'simulate']) {
    const r = cli([verb, 'world', '--stdin', '--frame', '25'], 0, final).value
    assert.equal(r.frame.t, 1.03)
    assert.deepEqual(r.frame.pose, cli(['query', 'camera', '--frame', '25', '--stdin'], 0, final).value)
  }
})

test('reject invalid camera arguments before loading relief or unrelated inputs, and complete without running a scene', async (t) => {
  for (const cmd of [
    ['run', 'project', ...frame, '--at', '1s'],
    ['test', 'world', ...saved, '--against', 'absent.yaml'],
    ['simulate', 'world', ...frame, ...saved],
  ]) {
    assert.equal(cli([...cmd, '-f', 'absent.json'], 1).error.code, 'input.conflict')
  }
  assert.equal(
    cli(
      [
        'run',
        'world',
        '-f',
        'examples/studio/worlds/03-krossa.json',
        '--bookmark',
        'absent',
        '--relief',
        'missing',
      ],
      1,
    ).error.code,
    'bookmark.missing',
  )
  assert.equal(cli(['run', 'world', '--stdin', '--frame', '721'], 1, input).error.code, 'camera.frame')
  assert.equal(
    cli(['simulate', 'world', '--stdin', '--frame', '721', '--replay', 'absent.json'], 1, input).error
      .code,
    'camera.frame',
  )
  const { dir } = await project(t)
  for (const [kind, body] of [
    ['project', recipe],
    ['world', input],
  ]) {
    await writeFile(join(dir, 'preview.json'), body)
    const result = processRun([
      'complete',
      '--project',
      dir,
      '--',
      'run',
      kind,
      '-f',
      'preview.json',
      '--bookmark',
      'q',
    ])
    assert.equal(result.stdout, 'quay\n', result.stderr)
  }
})
