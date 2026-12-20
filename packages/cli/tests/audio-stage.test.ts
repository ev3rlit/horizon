import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { parse, stringify } from 'yaml'
import {
  control,
  gain,
  pan,
  lowpass,
  mix,
  speaker,
  compileAudioGraph,
  audioGraph,
} from '../../../src/engine/audio/index.js'
import { milliseconds } from '../../../src/engine/composition/index.js'
import { normalized, quantity, range, sum } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, root, processRun } from './process.js'

const filter = ['create', 'audio-stage', '--mode', 'lowpass']
const direction = ['create', 'audio-stage', '--mode', 'pan']
const volume = ['create', 'audio-stage', '--mode', 'gain']
const knob = ['create', 'audio-control', 'cutoff', '--unit', 'Hz']
const limits = ['--min', '100', '--max', '9500']
const riverFilter = control('cutoff', range('Hz', 100, 9500), milliseconds(250))
const run = (args: string[], input?: unknown) =>
  cli(args, 0, input === undefined ? undefined : stringify(input)).value

test('recreate the valley water bus and preserve the stage order and per-use response times', async () => {
  const raw = processRun([...knob, ...limits, '--tau', '250ms', '--read-only', '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), riverFilter)
  const cutoff = cli([...filter, '--resonance-db', '-3', '--with', '-'], 0, raw.stdout).value
  const side = run(['create', 'audio-control', 'side', '--unit', 'ratio', '--tau', '0.12'])
  const level = run(['create', 'audio-control', 'water', '--unit', 'normalized', '--tau', '210ms'])
  const stages = [
    cutoff,
    run([...direction, '--with', '-'], side),
    run([...volume, '--with', '-'], level),
  ]
  const river = run(
    ['create', 'audio-bus', 'river', '--asset', 'water', '--loop', '--with', '-'],
    stages,
  )
  const valley = parse(await readFile(root + 'packages/cli/examples/valley.audioGraph.yaml', 'utf8'))
  assert.deepEqual(river, valley.parts[1])
  const plan = compileAudioGraph(audioGraph('Test', river, speaker('out', mix('river'))))
  assert.deepEqual(plan.sample({ side: -1, cutoff: 100, water: 1 }), { ok: true, value: [100, -1, 1] })
})
test('attach quantities and unevaluated measures without losing units, including zero and negative positions', () => {
  const expression = sum(quantity('Hz', 100), quantity('Hz', 900))
  assert.deepEqual(run([...filter, '--with', '-'], expression), lowpass(expression))
  assert.deepEqual(run([...filter, '--value', '0']), lowpass(quantity('Hz', 0)))
  assert.deepEqual(run([...direction, '--value', '-1']), pan(-1))
  assert.deepEqual(run([...volume, '--value', '0']), gain(0))
  assert.deepEqual(
    run(['create', 'audio-control', 'level', '--unit', 'normalized']),
    control('level', normalized()),
  )
})
test('reject wrong units, bad limits and sub-microsecond times at the original operand or flag', () => {
  const wrong = cli([...direction, '--with', '-'], 1, stringify(riverFilter))
  assert.equal(wrong.error.code, 'unit.mismatch')
  assert.deepEqual(wrong.locations[0].source, ['range', 'unit'])
  assert.equal(wrong.locations[0].file, '-')
  const wrongMeasure = cli([...filter, '--with', '-'], 1, stringify(quantity('m', 50)))
  assert.equal(wrongMeasure.error.code, 'unit.mismatch')
  assert.deepEqual(wrongMeasure.locations[0].source, ['unit'])
  const bounds = cli([...volume, '--with', '-'], 1, stringify(control('level', range(0, 1.1))))
  assert.equal(bounds.error.code, 'unit.normalized')
  assert.deepEqual(bounds.locations[0].source, ['range', 'max'])
  for (const [args, code, key] of [
    [[...knob, '--min', '10', '--max', '9'], 'unit.range', 'max'],
    [[...knob, ...limits, '--tau', '0.0000005'], 'audio.precision', 'tau'],
    [[...direction, '--value', '1.001'], 'audio.range', 'value'],
    [[...filter, '--value', '-8'], 'audio.range', 'value'],
    [[...volume, '--value', '2'], 'unit.normalized', 'value'],
  ] as const) {
    const error = cli([...args], 1).error
    assert.equal(error.code, code)
    assert.deepEqual(error.path, ['arguments', key])
  }
})
test('stage alternatives, filter-only resonance and Hz bounds are checked before opening inputs', async () => {
  const registry = createRegistry()
  const host = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail('unexpected read'),
  }
  const executeArgs = (argv: string[]) =>
    execute(parseArgv(argv, registry, 'stage').command, host, registry)
  const pure = await executeArgs([...direction, '--value', '0'])
  assert.ok(pure.ok)
  assert.deepEqual(pure.value, pan(0))
  const denied = await executeArgs([...filter, '--with', 'measure.yaml'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  for (const argv of [
    filter,
    [...direction, '--value', '0', '--resonance-db', '0'],
    [...filter, '--with', 'input.json', '--value', '1'],
    knob,
    [...knob, '--max', '1000'],
  ]) {
    assert.match(cli(argv, 1).error.code, /^input\.(conflict|required)$/)
  }
})
