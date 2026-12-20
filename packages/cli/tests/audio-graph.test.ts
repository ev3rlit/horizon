import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  audioGraph,
  bus,
  compileAudioGraph,
  compileAudioGraphResult,
  inspectAudioGraph,
  control,
  lowpass,
  gain,
  pan,
  looping,
  mix,
  sampleSource,
  replaceBus,
  speaker,
} from '../../../src/engine/audio/index.js'
import { milliseconds } from '../../../src/engine/composition/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import { range, normalized } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const air = bus(
  'air',
  looping('wind'),
  lowpass(control('high', range('Hz', 100, 11300), milliseconds(210)), -3),
  pan(0),
  gain(control('wind', normalized(), milliseconds(190))),
)
const river = bus(
  'river',
  looping('water'),
  lowpass(control('cutoff', range('Hz', 100, 9500), milliseconds(250)), -3),
  pan(control('side', range('ratio', -1, 1), milliseconds(120))),
  gain(control('water', normalized(), milliseconds(210))),
)
const master = (...inputs: string[]) =>
  speaker('main', mix(inputs), 0.84, milliseconds(600), milliseconds(110))
const meadow = audioGraph('Meadow', air, master('air'))
const valley = audioGraph('Valley', meadow, river, replaceBus(master('air', 'river')))
const levels = { wind: 0.4, high: 4000, water: 0.7, cutoff: 2150, side: -0.33 }
const file = 'packages/cli/examples/valley.audioGraph.yaml'
const input = 'packages/cli/examples/valley.levels.yaml'
const args = ['audio-graph', '-f', file]
const plan = compileAudioGraph(valley)
function reference(...argv: string[]) {
  const run = processRun(argv, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(run.status, 0, run.stderr + run.stdout)
  return JSON.parse(run.stdout)
}
test('compile the nested Valley graph and read it with the same sample and inspector as the engine', async (t) => {
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), valley)
  assert.deepEqual(parse(readFileSync(root + input, 'utf8')), levels)
  assert.deepEqual(cli(['get', 'schema', 'audio-graph']).value, reference('--schema=audioGraph'))
  const check = cli(['validate', ...args]).value
  assert.deepEqual(check, { valid: true, id: 'Valley', buses: 2, controls: 5, assets: 2, unused: 0 })
  const accepted = processRun(['validate', ...args, '--pass-through'])
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.equal(accepted.stderr, '')
  assert.deepEqual(
    cli(['compile', 'audio-graph', '--stdin'], 0, accepted.stdout).value,
    reference(file, '--ir'),
  )
  const info = cli(['inspect', ...args, '--read-only']).value
  assert.deepEqual(info.graph, inspectAudioGraph(plan))
  assert.deepEqual({ ok: true, ...info }, reference(file))
  const sample = cli(['inspect', ...args, '--input', input]).value
  assert.deepEqual({ ok: true, ...sample }, reference(file, '--input=' + input))
  assert.deepEqual(sample.values, [4000, 0.4, 2150, -0.33, 0.7])
  assert.deepEqual(
    cli(['query', ...args, '--input', '-'], 0, JSON.stringify(levels)).value,
    sample.values,
  )
  const board = inspector(
    'Bus',
    readout('speaker', '출력', valueAt('output', 'id'), ' / ', valueAt('assets', 0)),
  )
  const { dir } = await project(t)
  const view = join(dir, 'mix.inspector.yaml')
  await writeFile(view, stringify(board))
  const inspected = cli(['inspect', ...args, '--inspector', '-'], 0, stringify(board)).value
  assert.deepEqual({ ok: true, ...inspected }, reference(file, '--inspector=' + view))
  assert.equal(inspected.inspection.values[0].value, 'main / wind')
  assert.equal(
    cli(['inspect', ...args, '--input', input, '--inspector', 'bogus.yaml'], 1).error.code,
    'input.conflict',
  )
})
test('emit only reachable buses in dependency order, identify unused recordings and follow edited source ranges', async () => {
  const hillside = audioGraph(
    'Hillside',
    bus('off', sampleSource('unused'), gain(control('hidden', normalized()))),
    valley,
    bus('echo', mix('air', 'river'), gain(0.75)),
    replaceBus(master('echo', 'air')),
  )
  const text = '# 계곡 ⛰️\r\n' + stringify(hillside).replaceAll('\n', '\r\n')
  const compiled = compileAudioGraph(hillside)
  const registry = createRegistry()
  const host = { project: '.', permissions: ['read', 'filesystem'] as const, read: async () => text }
  const run = (verb: string, ...more: string[]) =>
    execute(parseArgv([verb, ...args, ...more], registry, 'valley').command, host, registry)
  for (const key of ['buses', 'assets', 'output', 'controls', 'steps', 'unused'] as const) {
    const result = await run('compile', '--emit', key)
    assert.ok(result.ok)
    assert.deepEqual(result.value, compiled[key])
  }
  assert.deepEqual(compiled.assets, ['wind', 'water'])
  assert.deepEqual(compiled.unused, ['off'])
  assert.deepEqual(
    compiled.controls.map((c) => c.id),
    ['high', 'wind', 'cutoff', 'side', 'water'],
  )
  const spans = cli(['explain', 'audio-graph', '--stdin'], 0, text).value
  const last = spans.steps.at(-1)
  assert.deepEqual(last.previous.source, ['parts', 1, 'parts', 2, 'bus'])
  assert.deepEqual(spans.output.source.source, ['parts', 3, 'bus'])
  assert.deepEqual(spans.buses[2].source.source, ['parts', 2])
  const cutoff = spans.controls[2].source
  assert.match(text.slice(cutoff.start.offset, cutoff.end.offset), /cutoff/)
})
test('sample rejects extra, missing, out-of-range and nonnumeric controls at the input, retaining public issue paths', () => {
  const request = ['query', ...args, '--input', '-']
  for (const data of [
    { ...levels, side: -1.1 },
    { ...levels, high: 11301 },
    { ...levels, phantom: 1 },
    { ...levels, wind: '0.2' },
    { wind: 0 },
    [],
    null,
  ]) {
    const direct = plan.sample(data as unknown as Record<string, number>)
    assert.ok(!direct.ok)
    const failed = cli(request, 1, JSON.stringify(data))
    assert.deepEqual(failed.error, direct.error)
    assert.equal(failed.locations[0].file, '-')
    assert.deepEqual(
      failed.locations[0].source,
      direct.error.code === 'audio.missing' ? [] : direct.error.path.slice(1),
    )
  }
  assert.equal(
    cli(['query', 'audio-graph', '--stdin', '--input', '-'], 1, '{}').error.code,
    'input.conflict',
  )
})
test('check graph cycles, terminal references, duplicate links and incompatible control ranges before reading input', async () => {
  const registry = createRegistry()
  const request = parseArgv(['inspect', ...args, '--input', input], registry, 'check').command
  const bad = [
    audioGraph('NoSpeaker', air),
    audioGraph('Missing', master('gone')),
    audioGraph('Repeated', air, master('air', 'air')),
    audioGraph('Cycle', bus('echo', mix('echo')), master('echo')),
    audioGraph('Terminal', bus('echo', mix('main')), master('echo')),
    audioGraph(
      'TwoRanges',
      air,
      bus('echo', mix('air'), gain(control('wind', range('normalized', 0, 0.2)))),
      master('echo'),
    ),
  ]
  for (const graph of bad) {
    const direct = compileAudioGraphResult(graph)
    assert.ok(!direct.ok)
    const reads: string[] = []
    const response = await execute(
      request,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (name) => {
          reads.push(name)
          return stringify(graph)
        },
      },
      registry,
    )
    assert.ok(!response.ok)
    assert.deepEqual(response.error, direct.error)
    assert.equal(response.locations?.[0].file, file)
    assert.deepEqual(reads, [file])
  }
})
