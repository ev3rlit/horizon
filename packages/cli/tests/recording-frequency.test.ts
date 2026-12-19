import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  compileGame,
  component,
  entity,
  frequency,
  game,
  increment,
  ref,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { compileTrials, seeds, trial, trials } from '../../../src/engine/trials/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const camera = game(
  entity('Camera', component('frames', 0), when(frequency(60), increment('frames', 1))),
)
const file = 'camera.json'
const record = ['create', 'recording', '-f', file, '--at', '1s']
const play = ['recording', '--game', file, '--stdin']
const rate = ['--frequency', '60']
const json = JSON.stringify
test('record at the same frequency as a shutter and retain fixed-interval sampling as a distinct input', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, file), json(camera))
  const expected = unwrap(compileGame(camera).replay({ through: 1, step: frequency(60) }))
  const raw = processRun([...record, ...rate, '--pass-through', ...flags])
  assert.equal(raw.status, 0, raw.stdout + raw.stderr)
  assert.equal(raw.stderr, '')
  assert.deepEqual(JSON.parse(raw.stdout), expected.ir)
  const exact = call(['replay', ...play, '--limit', '128'], 0, raw.stdout).value
  assert.equal(exact.next, null)
  assert.deepEqual(exact.frames, [...expected])
  assert.equal(exact.frames.length, 61)
  assert.equal(exact.frames[2].tick, 33333)
  assert.equal(exact.frames[60].state.values['Camera.frames'], 60)
  assert.equal(call(['verify', ...play], 0, raw.stdout).value.frames, 61)
  const previous = call([...record, '--step', String(1 / 60)]).value
  assert.equal(previous.step, 1 / 60)
  assert.equal(call(['verify', ...play], 0, json(previous)).value.frames, 119)
})
test('a 60000 per 1001s grid plus repeated samples survives a two-worker trial and a bounded page', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, file), json(camera))
  const step = frequency(60000, seconds(1001))
  const source = { through: 1, step, samples: [0.25, 0.25, 0.000001] }
  const args = [
    ...record,
    '--frequency',
    '60000',
    '--window',
    '1001s',
    '--samples',
    '["250ms",0.25,0.000001]',
  ]
  const ir = call(args).value
  const expected = unwrap(compileGame(camera).replay(source))
  assert.deepEqual(ir, expected.ir)
  assert.deepEqual(call(['replay', ...play, '--limit', '7', '--offset', '1'], 0, json(ir)).value, {
    offset: 1,
    next: 8,
    frames: [...expected].slice(1, 8),
  })
  const series = call(
    [
      'create',
      'trials',
      'scan',
      '--game',
      file,
      '--signals',
      '["Camera.frames"]',
      '--seeds',
      '[8,3]',
      '--stdin',
    ],
    0,
    json(ir),
  ).value
  const direct = trials(camera, ref('Camera', 'frames'), seeds('scan', source, 8, 3))
  const expectedReport = unwrap(compileTrials(direct).run())
  assert.deepEqual(
    call(['run', 'trials', '--stdin', '--workers', '2'], 0, json(series)).value,
    expectedReport,
  )
  assert.deepEqual(call(['run', 'trials', '--stdin'], 0, json(series)).value, expectedReport)
})
test('mutually exclusive options and invalid observation windows fail before loading a game', async () => {
  const registry = createRegistry()
  const files: string[] = []
  for (const [flags, code, key] of [
    [[...rate, '--step', '1s'], 'input.conflict', 'step'],
    [['--window', '1s'], 'input.required', 'frequency'],
    [[...rate, '--window', 'tomorrow'], 'time.invalid', 'window'],
    [['--frequency', '0'], 'schema.invalid', 'frequency'],
    [['--frequency', '1.5'], 'schema.invalid', 'frequency'],
  ] as const) {
    const result = await execute(
      parseArgv([...record, ...flags], registry, 'bad').command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (file) => {
          files.push(file)
          return json(camera)
        },
      },
      registry,
    )
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, ['arguments', key])
  }
  assert.deepEqual(files, [])
})
test('schedule errors identify the count and window in the recording and trial documents', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, file), json(camera))
  for (const [flags, step, code, key] of [
    [['--frequency', '1001'], frequency(1001), 'schedule.frequency', 'count'],
    [
      ['--frequency', '1', '--window', '0.0100005'],
      frequency(1, seconds(0.0100005)),
      'schedule.window',
      'window',
    ],
  ] as const) {
    const bad = { through: 1, step }
    const error = call([...record, ...flags], 1).error
    const direct = compileGame(camera).replay(bad)
    assert.ok(!direct.ok)
    assert.deepEqual(error, direct.error)
    assert.equal(error.code, code)
    assert.deepEqual(error.path, ['step', key])
    const doc = json(bad)
    const linked = call(['validate', ...play], 1, doc)
    assert.deepEqual(linked.error, error)
    assert.deepEqual(linked.locations[0].source, ['step', key])
    const input = trials(
      camera,
      ref('Camera', 'frames'),
      trial('early', { through: 0 }),
      trial('late', bad),
    )
    const source = json(input)
    const invalid = cli(['validate', 'trials', '--stdin'], 1, source)
    assert.equal(invalid.error.code, code)
    const point = invalid.locations[0]
    assert.deepEqual(point.source, ['runs', 1, 'recording', 'step', key])
    assert.equal(source.slice(point.start.offset, point.end.offset), json(step[key]))
  }
})
