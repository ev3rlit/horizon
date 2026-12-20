import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  compileGameResult,
  component,
  emit,
  entity,
  event,
  field,
  game,
  integerInput,
  payload,
  rule,
  set,
  when,
} from '../../../src/engine/composition/index.js'
import { cli, expedition } from './process.js'
import { project } from './sessions.js'

const json = (item: unknown) => JSON.stringify(item)
const take = field('take', integerInput(1, 20))
const jump = event('jump', '장면 이동', take)
const remember = set('last', payload(take))
const notify = emit('filming', payload(take))
const expected = rule('mark', when(jump, remember, notify))
const create = ['create', 'rule', 'mark', '-f', 'jump.yaml', '--effects', '-']

test('assemble a named event rule from independent declarations and replay its actual game', async (t) => {
  const { call, dir } = await project(t)
  await writeFile(join(dir, 'jump.yaml'), stringify(jump))
  const first = call(create, 0, json(remember)).value
  assert.deepEqual(first, rule('mark', when(jump, remember)))
  await writeFile(join(dir, 'first.json'), json(first))
  const next = call(['compose', 'rule', '-f', 'first.json', '--with', '-'], 0, stringify([notify])).value
  assert.deepEqual(next, expected)
  assert.deepEqual(call(create, 0, json([remember, notify])).value, expected)
  assert.deepEqual(call(['validate', 'rule', '--stdin'], 0, json(next)).value, {
    valid: true,
    id: 'mark',
    trigger: 'event',
    effects: 2,
    ports: 0,
  })
  const base = entity('Camera', component('last', 0))
  await writeFile(join(dir, 'camera.yaml'), stringify(base))
  const camera = call(
    ['compose', 'entity', 'Camera', '-f', 'camera.yaml', '--with', '-'],
    0,
    json(next),
  ).value
  const scene = call(['create', 'game', '--stdin'], 0, json(camera)).value
  assert.deepEqual(scene, game(entity('Camera', component('last', 0), expected)))
  await writeFile(join(dir, 'film.json'), json(scene))
  const input = call([
    'create',
    'replay',
    '--game',
    'film.json',
    '--event',
    'jump',
    '--at',
    '1s',
    '--value',
    '{"take":3}',
  ]).value
  const frame = call(
    ['replay', 'game', '-f', 'film.json', '--replay', '-', '--at', '1s'],
    0,
    json(input),
  ).value
  assert.equal(frame.state.values['Camera.last'], 3)
  assert.deepEqual(
    frame.outputs.map(({ name, value, rule }: { name: string; value: number; rule: string }) => [
      name,
      value,
      rule,
    ]),
    [['filming', 3, 'Camera#mark']],
  )
})

test('export rule sections and rebuild anonymous, named system and port-bound declarations without binding their IDs', async (t) => {
  const { call, dir } = await project(t)
  for (const [id, file] of [
    ['Crosswind/Scout#0', expedition],
    ['Shutter/West#shoot', 'packages/cli/examples/survey.game.yaml'],
    ['Link#physics', 'packages/cli/examples/fall.scenario.yaml'],
  ]) {
    const path = ['export', 'rule', id, '-f', file]
    const base = cli(path).value
    const selections = ['trigger', 'effects', ...(base.ports ? ['ports'] : [])]
    for (const key of selections) {
      const part = cli([...path, '--emit', key]).value
      assert.deepEqual(part, base[key])
      await writeFile(join(dir, key + '.json'), json(part))
    }
    const result = call([
      'create',
      'rule',
      ...(base.id ? [base.id] : []),
      '-f',
      'trigger.json',
      '--effects',
      'effects.json',
      ...(base.ports ? ['--ports', 'ports.json'] : []),
    ]).value
    assert.deepEqual(result, base)
    const extended = call(['compose', 'rule', '--stdin', '--with', 'effects.json'], 0, json(base)).value
    assert.deepEqual(extended, { ...base, effects: [...base.effects, ...base.effects] })
    if (!base.ports) assert.equal(cli([...path, '--emit', 'ports'], 1).error.code, 'rule.ports')
  }
})

test('distinguish declaration faults from game linking and report the contributing effect document', async (t) => {
  const { call, dir } = await project(t)
  await writeFile(join(dir, 'jump.yaml'), stringify(jump))
  const broken = call(create, 1, stringify([notify, { kind: 'wait', duration: 'late' }]))
  assert.equal(broken.locations[0].file, '-')
  assert.deepEqual(broken.locations[0].source, [1, 'duration'])
  assert.equal(call(create, 1, '[]').error.code, 'schema.invalid')
  const maximum = call(create, 0, json(Array(64).fill(notify))).value
  await writeFile(join(dir, 'actions.json'), json(notify))
  const full = call(['compose', 'rule', '--stdin', '--with', 'actions.json'], 1, json(maximum))
  assert.equal(full.error.code, 'schema.invalid')
  assert.equal(full.locations[0].file, 'actions.json')
  assert.deepEqual(full.locations[0].source, [])
  assert.deepEqual(
    call(['create', 'rule', 'Camera#mark', '-f', 'jump.yaml', '--effects', '-'], 1, json(notify)).error
      .path,
    ['resource', 'id'],
  )
  const dangling = call(create, 0, json(remember)).value
  const absent = call(['create', 'game', '--stdin'], 1, json(entity('Camera', dangling)))
  const linked = compileGameResult(game(entity('Camera', dangling)))
  assert.ok(!linked.ok)
  assert.deepEqual(absent.error, linked.error)
  assert.deepEqual(absent.locations[0].source, linked.error.path.slice(2))
  assert.equal(
    call(['create', 'rule', '--stdin', '--effects', '-'], 1, json(jump)).error.code,
    'input.conflict',
  )
})
