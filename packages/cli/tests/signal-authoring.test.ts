import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileSignalsResult,
  signalsSchema,
  signals,
  signalsResult,
} from '../../../src/engine/signals/index.js'
import { game, entity, component } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { processRun, root } from './process.js'

const base = signalsSchema.parse(
  parse(readFileSync(root + 'packages/cli/examples/gravity.signals.yaml', 'utf8')),
)
const [gravity, dial] = base.bindings
const single = unwrap(signalsResult('Controller', base.game, gravity))
const json = (value: unknown) => JSON.stringify(value, null, 2)
const yaml = (value: unknown) =>
  '\uFEFF# 🎼 연결\r\n' + stringify(value, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n')
const create = ['create', 'signals', 'Controller', '--game', 'scene.json', '--stdin']
const add = ['compose', 'signals', '-f', 'previous.yaml', '--with', '-']

test('create from bindings and compose a second link without changing the first source or re-reading files', async (t) => {
  const { dir, flags, call } = await project(t)
  const original = yaml(single)
  const file = join(dir, 'previous.yaml')
  await writeFile(file, original)
  await writeFile(join(dir, 'scene.json'), json(base.game))
  const expected = signals(single, dial)
  assert.deepEqual(call(create, 0, json(gravity)).value, single)
  assert.deepEqual(call(create, 0, yaml([gravity, dial])).value, expected)
  assert.deepEqual(call(add, 0, json([])).value, single)
  const raw = processRun([...add, ...flags, '--pass-through', '--read-only'], yaml(dial))
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.equal(raw.stderr, '')
  assert.deepEqual(JSON.parse(raw.stdout), expected)
  assert.deepEqual(
    call(['compile', 'signals', '--stdin'], 0, raw.stdout).value,
    unwrap(compileSignalsResult(expected)).game.ir,
  )
  assert.equal(await readFile(file, 'utf8'), original)
  const registry = createRegistry()
  const reads: string[] = []
  const command = parseArgv([...add, '--request-id', 'couple'], registry, 'couple').command
  const result = await execute(
    command,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      stdin: async () => json([dial]),
      read: async (name) => {
        reads.push(name)
        return original
      },
    },
    registry,
  )
  assert.deepEqual(reads, ['previous.yaml'])
  assert.deepEqual(result, call([...add, '--request-id', 'couple'], 0, json([dial])))
})
test('a later writer retains the full binding index but maps to the new list or scalar in the right document', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'previous.yaml'), yaml(single))
  for (const value of [gravity, [dial, gravity]]) {
    const text = yaml(value)
    const conflict = call(add, 1, text)
    const direct = compileSignalsResult(signals(single, value))
    assert.ok(!direct.ok)
    assert.deepEqual(conflict.error, direct.error)
    assert.equal(conflict.error.code, 'signal.writer')
    const loc = conflict.locations[0]
    assert.equal(loc.file, '-')
    assert.deepEqual(loc.source, [...(Array.isArray(value) ? [1] : []), 'target', 'ref'])
    assert.match(text.slice(loc.start.offset, loc.end.offset), /gravity/)
  }
  const invalid = structuredClone(dial)
  invalid.target.space = 'wrong'
  const first = yaml(signals('Controller', base.game, invalid))
  await writeFile(join(dir, 'previous.yaml'), first)
  const failure = call(add, 1, json(gravity))
  assert.equal(failure.error.code, 'signal.space')
  assert.equal(failure.locations[0].file, 'previous.yaml')
  assert.deepEqual(failure.locations[0].source, ['bindings', 0, 'target', 'space'])
  assert.equal(first.slice(failure.locations[0].start.offset, failure.locations[0].end.offset), 'wrong')
})
test('bind a standalone game from stdin, reject conflicts and attribute problems to fields in the underlying game', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'ports.yaml'), yaml([gravity]))
  const input = ['create', 'signals', 'Controller', '--game', '-', '-f', 'ports.yaml']
  assert.deepEqual(call(input, 0, json(base.game)).value, single)
  assert.equal(
    call([...create.slice(0, -2), '-', '--stdin'], 1, json(gravity)).error.code,
    'input.conflict',
  )
  const invalid = game(base.game, entity('Audio', component('ready', 0)))
  const body = json(invalid)
  const bad = call(input, 1, body)
  const failure = compileSignalsResult(signals('Controller', invalid, gravity))
  assert.ok(!failure.ok)
  assert.deepEqual(bad.error, failure.error)
  const point = bad.locations[0]
  assert.deepEqual(point.source, ['entities', 4, 'id'])
  assert.equal(point.file, '-')
  assert.equal(body.slice(point.start.offset, point.end.offset), '"Audio"')
  const duplicate = call([...input.slice(0, 2), 'Body', ...input.slice(3)], 1, json(base.game))
  assert.equal(duplicate.error.code, 'signal.duplicate')
  assert.equal(duplicate.locations, undefined)
  assert.equal(call(input, 1, json(base)).error.code, 'schema.invalid')
})
