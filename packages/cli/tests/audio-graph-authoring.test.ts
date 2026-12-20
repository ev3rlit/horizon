import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  audioGraph,
  bus,
  speaker,
  looping,
  sampleSource,
  mix,
  replaceBus,
  removeBus,
  pan,
  gain,
  compileAudioGraph,
} from '../../../src/engine/audio/index.js'
import { milliseconds } from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const graph = 'audio-graph'
const compose = ['compose', graph, '-f', 'base.yaml']
const make = ['create', graph, 'Meadow', '--with']
const breeze = bus('air', looping('wind'))
const water = bus('river', sampleSource('water'))
const out = (...ids: string[]) => speaker('out', mix(ids), 0.75, milliseconds(200), milliseconds(80))
const meadow = audioGraph('Meadow', breeze, out('air'))
const busArg = ['create', 'audio-bus', 'air']
function speakerArgs(...ids: string[]) {
  return [
    'create',
    'audio-speaker',
    'out',
    '--inputs',
    JSON.stringify(ids),
    '--gain',
    '0.75',
    '--attack',
    '200ms',
    '--release',
    '0.08',
  ]
}
function forward(args: string[], input?: string) {
  const run = processRun([...args, '--read-only', '--pass-through'], input)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stderr, '')
  return run.stdout
}
test('author looping and one-shot buses, attach a speaker, then make an unused route audible through an explicit replacement', async (t) => {
  const { dir, call } = await project(t)
  const source = forward([...busArg, '--asset', 'wind', '--loop'])
  assert.deepEqual(JSON.parse(source), breeze)
  const main = forward(speakerArgs('air'))
  assert.deepEqual(JSON.parse(main), out('air'))
  await writeFile(join(dir, 'speaker.json'), main)
  assert.deepEqual(call([...make, '-', '--speaker', 'speaker.json'], 0, source).value, meadow)
  const nested = forward(['create', graph, 'Valley', '--with', '-'], JSON.stringify(meadow))
  const river = forward(['create', 'audio-bus', 'river', '--asset', 'water'])
  assert.deepEqual(JSON.parse(river), water)
  const file = join(dir, 'base.yaml')
  await writeFile(file, stringify(JSON.parse(nested)))
  const more = call([...compose, '--with', '-'], 0, river).value
  assert.deepEqual(more, audioGraph('Valley', meadow, water))
  assert.deepEqual(compileAudioGraph(more).unused, ['river'])
  await writeFile(file, stringify(more))
  const active = call([...compose, '--replace', '-'], 0, forward(speakerArgs('air', 'river'))).value
  assert.deepEqual(active, audioGraph('Valley', meadow, water, replaceBus(out('air', 'river'))))
  assert.deepEqual(compileAudioGraph(active).assets, ['wind', 'water'])
  const reduced = call([...compose, '--remove', 'river']).value
  assert.deepEqual(reduced, audioGraph('Valley', meadow, water, removeBus('river')))
  assert.deepEqual(parse(await readFile(file, 'utf8')), more)
})
test('append single stages and arrays to a mix bus; keep operand positions and order through graph compilation', async (t) => {
  const { dir, call } = await project(t)
  const combine = ['create', 'audio-bus', 'channel', '--inputs', '["river","air"]']
  const raw = forward([...combine, '--with', '-'], stringify(pan(-0.25)))
  const edit = join(dir, 'sum.json')
  await writeFile(edit, raw)
  const steps = [gain(0.5), pan(0.1)]
  const complete = call(
    ['compose', 'audio-bus', '-f', 'sum.json', '--with', '-'],
    0,
    JSON.stringify(steps),
  ).value
  assert.deepEqual(complete, bus('channel', mix('river', 'air'), pan(-0.25), steps))
  const parts = [breeze, water, complete, out('channel')]
  const published = call([...make, '-'], 0, stringify(parts)).value
  assert.deepEqual(published, audioGraph('Meadow', parts))
  assert.deepEqual(compileAudioGraph(published).buses.at(-1)?.input, { kind: 'mix', inputs: [1, 0] })
  const malformed = call(
    ['compose', 'audio-bus', '-f', 'sum.json', '--with', '-'],
    1,
    JSON.stringify([...steps, {}]),
  )
  assert.equal(malformed.locations[0].file, '-')
  assert.ok(malformed.locations.some((l: { source: unknown[] }) => l.source[0] === 2))
})
test('resolve only after the complete edit, keeping errors on existing links, new buses, and the speaker operand', async (t) => {
  const { dir, call } = await project(t)
  const file = join(dir, 'base.yaml')
  await writeFile(file, stringify(meadow))
  const stale = call([...compose, '--remove', 'air'], 1)
  assert.equal(stale.error.code, 'audio.input')
  assert.deepEqual(stale.locations[0].source, ['parts', 1, 'input', 'inputs', 0])
  const bad = call([...compose, '--replace', '-'], 1, JSON.stringify(out('unknown')))
  assert.equal(bad.error.code, 'audio.input')
  assert.deepEqual(bad.locations[0].source, ['input', 'inputs', 0])
  assert.equal(bad.locations[0].file, '-')
  const missing = call([...compose, '--remove', 'ghost'], 1)
  assert.equal(missing.error.code, 'audio.unknown')
  assert.equal(missing.locations, undefined)
  const cycle = call([...compose, '--with', '-'], 1, stringify([water, bus('spiral', mix('spiral'))]))
  assert.equal(cycle.error.code, 'audio.cycle')
  assert.deepEqual(cycle.locations[0].source, [1, 'input', 'inputs', 0])
  await writeFile(join(dir, 'first.json'), JSON.stringify(breeze))
  const noParent = call([...make, 'first.json', '--speaker', '-'], 1, stringify(out('absent')))
  assert.deepEqual(noParent.locations[0].source, ['input', 'inputs', 0])
  assert.equal(noParent.locations[0].file, '-')
  await writeFile(file, stringify(audioGraph('Future', out('air'))))
  const repaired = call([...compose, '--with', '-'], 0, stringify(breeze)).value
  assert.deepEqual(repaired, audioGraph('Future', out('air'), breeze))
  assert.equal(call([...make, '-', '--speaker', '-'], 1, '{}').error.code, 'input.conflict')
})
test('restrict source alternatives, speaker levels and file access before reading any operands', async () => {
  const registry = createRegistry()
  const flags = ['--asset', 'wind']
  const host = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail('unexpected read'),
  }
  const run = (argv: string[]) => execute(parseArgv(argv, registry, 'decl').command, host, registry)
  const pure = await run([...busArg, ...flags, '--loop'])
  assert.ok(pure.ok)
  assert.deepEqual(pure.value, breeze)
  const denied = await run([...busArg, ...flags, '--with', 'level.yaml'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  for (const params of [[], ['--inputs', '["air"]', '--loop'], [...flags, '--inputs', '["air"]']]) {
    const failed = cli([...busArg, ...params], 1)
    assert.match(failed.error.code, /^input\.(required|conflict)$/)
  }
  assert.equal(
    cli(['create', 'audio-speaker', 'out', '--inputs', '["air"]', '--gain', '1.1'], 1).ok,
    false,
  )
  assert.equal(
    cli(['create', 'audio-speaker', 'out', '--inputs', '["air"]', '--attack', '2m/s'], 1).error.code,
    'time.invalid',
  )
  const example = parse(await readFile(root + 'packages/cli/examples/valley.audioGraph.yaml', 'utf8'))
  assert.deepEqual(
    cli(['create', graph, 'Soundscape', '--with', '-'], 0, JSON.stringify(example)).value,
    audioGraph('Soundscape', example),
  )
})
