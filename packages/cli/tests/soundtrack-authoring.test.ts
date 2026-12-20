import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify, parse } from 'yaml'
import {
  compileSoundtrack,
  soundtrack,
  music,
  stem,
  onOutput,
  crossfade,
  maxOutputs,
} from '../../../src/engine/audio/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/watch.soundtrack.json'
const plan = compileSoundtrack(JSON.parse(readFileSync(root + file, 'utf8')))
const { music: score, outputs } = plan.ir
const [engage, alarm, clear] = outputs
const branch = ['branch', 'soundtrack', '-f', file, '--at', '1s']
const compose = ['compose', 'soundtrack', '-f', file]
const port = 'packages/cli/examples/port.music.yaml'

test('rebuild the recording from separate music and game outputs, or replace only the underlying score', async (t) => {
  const { dir, call } = await project(t)
  const create = ['create', 'soundtrack', '-f', 'score.json', '--read-only']
  await writeFile(join(dir, 'score.json'), JSON.stringify(score))
  assert.deepEqual(call(create).value, soundtrack(score))
  const first = call([...create, '--with', '-'], 0, stringify(engage)).value
  assert.deepEqual(first, soundtrack(score, engage))
  await writeFile(join(dir, 'take.json'), JSON.stringify(first))
  const build = ['compose', 'soundtrack', '-f', 'take.json', '--with', '-']
  assert.deepEqual(call(build, 0, stringify([alarm, clear])).value, plan.ir)
  assert.deepEqual(call([...create, '--with', '-'], 0, JSON.stringify(outputs)).value, plan.ir)
  const changed = cli([...compose, '--music', port]).value
  const newScore = parse(readFileSync(root + port, 'utf8'))
  assert.deepEqual(changed, soundtrack(newScore, outputs))
  assert.equal(compileSoundtrack(changed).duration, 4.5)
  const next = { ...alarm, time: 6 }
  assert.deepEqual(
    cli([...compose, '--music', port, '--with', '-'], 0, stringify(next)).value,
    soundtrack(newScore, outputs, next),
  )
})
test('branch inclusively across simultaneous reports and do not move an interrupted transition', async (t) => {
  const { call, dir } = await project(t)
  const again = { ...clear, time: 1 }
  const cancel = { ...alarm, time: 1 }
  const original = soundtrack(score, engage, alarm, again, clear)
  const saved = stringify(original)
  const path = join(dir, 'watch.yaml')
  await writeFile(path, saved)
  const args = ['branch', 'soundtrack', '-f', 'watch.yaml', '--read-only']
  for (const [label, seconds] of [
    ['999999us', 0.999999],
    ['0.9999996', 0.9999996],
    ['1s', 1],
    ['6.5', 6.5],
  ] as const) {
    const cut = call([...args, '--at', label]).value
    assert.deepEqual(cut, unwrap(compileSoundtrack(original).branch(seconds)).ir)
  }
  const actual = call([...args, '--at', '1s', '--with', '-'], 0, stringify(cancel)).value
  const expected = unwrap(compileSoundtrack(original).branch(1, cancel))
  assert.deepEqual(actual, expected.ir)
  assert.deepEqual(compileSoundtrack(actual).read(1.5), expected.read(1.5))
  assert.equal(await readFile(path, 'utf8'), saved)
  assert.deepEqual(cli(branch).value, soundtrack(score, engage, alarm))
})
test('time, order, precision and replacement failures point into the operand and preserve the base', () => {
  const before = readFileSync(root + file, 'utf8')
  const errors = [
    [branch, [{ ...engage, time: 0.999 }], 'music.past', 0],
    [branch, [{ ...engage, time: 2 }, clear], 'music.order', 1],
    [compose, [{ ...clear, time: 1.5000002 }], 'music.precision', 0],
  ] as const
  for (const [args, batch, code, index] of errors) {
    const fail = cli([...args, '--with', '-'], 1, stringify(batch))
    assert.equal(fail.error.code, code)
    assert.deepEqual(fail.locations[0].source, [index, 'time'])
    assert.deepEqual(fail.error.path, ['outputs', (args === branch ? 2 : 3) + index, 'time'])
  }
  const wrong = music('Broken', stem('pier'), onOutput('alarm', crossfade('missing', seconds(2))))
  const rejected = cli([...compose, '--music', '-'], 1, stringify(wrong))
  assert.deepEqual(rejected.error.path, ['music', 'parts', 1, 'fade', 'target'])
  assert.deepEqual(rejected.locations[0].source, ['parts', 1, 'fade', 'target'])
  assert.equal(readFileSync(root + file, 'utf8'), before)
  assert.equal(cli([...compose, '--with', '-', '--music', '-'], 1, '{}').error.code, 'input.conflict')
  for (const time of ['-1s', '24h1s']) {
    const error = cli(['branch', 'soundtrack', '-f', file, '--at', time], 1)
    assert.equal(error.error.code, 'music.time')
    assert.equal(error.locations, undefined)
  }
})
test('capacity depends on the retained prefix and invalid combinations never read operands', async () => {
  const registry = createRegistry()
  const timeline = Array.from({ length: maxOutputs }, (_, i) => ({ ...engage, time: i }))
  const input = JSON.stringify(soundtrack(score, timeline))
  const reads: string[] = []
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (file: string) => {
      reads.push(file)
      return file === 'extra.json' ? JSON.stringify({ ...alarm, time: maxOutputs }) : input
    },
  }
  const request = (at: string) =>
    parseArgv(
      ['branch', 'soundtrack', '-f', 'score.json', '--at', at, '--with', 'extra.json'],
      registry,
      'capacity',
    ).command
  const accepted = await execute(request(String(maxOutputs - 2)), host, registry)
  if (!accepted.ok) assert.fail(accepted.error.code)
  assert.equal((accepted.value as typeof plan.ir).outputs.length, maxOutputs)
  const denied = await execute(request(String(maxOutputs - 1)), host, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'music.capacity')
  assert.equal(denied.locations?.[0].file, 'extra.json')
  reads.length = 0
  const invalid = await execute(
    { ...request('1'), verb: 'compose', arguments: { file: 'score.json' } },
    host,
    registry,
  )
  assert.ok(!invalid.ok)
  assert.equal(invalid.error.code, 'input.required')
  assert.deepEqual(reads, [])
})
