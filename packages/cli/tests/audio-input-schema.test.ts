import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'
import {
  audioGraph,
  bus,
  compileAudioGraph,
  control,
  gain,
  looping,
  mix,
  pan,
  speaker,
  replaceBus,
} from '../../../src/engine/audio/index.js'
import { normalized, range } from '../../../src/engine/units/index.js'
import { cli, processRun, root } from './process.js'

const valley = 'packages/cli/examples/valley.audioGraph.yaml'
const describe = ['describe', 'audio-graph']
test('describe only the required input bindings and assets of a compiled graph, in engine slot order', async () => {
  const plan = compileAudioGraph(parse(await readFile(root + valley, 'utf8')))
  const view = cli([...describe, '-f', valley]).value
  assert.equal(view.id, plan.ir.id)
  assert.deepEqual(view.assets, plan.assets)
  assert.deepEqual(view.controls, plan.controls)
  assert.deepEqual(
    view.inputSchema.required,
    plan.controls.map((c) => c.id),
  )
  assert.equal(view.inputSchema.additionalProperties, false)
  for (const { id, range } of plan.controls)
    assert.deepEqual(view.inputSchema.properties[id], {
      type: 'number',
      minimum: range.min,
      maximum: range.max,
      description: range.unit,
    })
  const emitted = processRun([
    ...describe,
    '-f',
    valley,
    '--emit',
    'schema',
    '--pass-through',
    '--read-only',
  ])
  assert.equal(emitted.status, 0, emitted.stderr)
  assert.deepEqual(JSON.parse(emitted.stdout), view.inputSchema)
})
test('one property per live slot, including names from Object.prototype, and no keys for a static mix', () => {
  const out = (id: string) => speaker('out', mix(id))
  const values = control('constructor', normalized())
  const source = audioGraph(
    'Shared',
    bus(
      'front',
      looping('x'),
      gain(values),
      pan(control('toString', range('ratio', -0.5, 1))),
      gain(values),
    ),
    out('front'),
    bus('back', looping('y')),
  )
  const schema = (g: unknown) =>
    cli([...describe, '--stdin', '--emit', 'schema'], 0, JSON.stringify(g)).value
  const named = schema(source)
  assert.deepEqual(named.required, ['constructor', 'toString'])
  assert.equal(named.properties.constructor.maximum, 1)
  assert.equal(named.properties.toString.minimum, -0.5)
  const edited = audioGraph('Static', source, replaceBus(out('back')))
  const empty = schema(edited)
  assert.deepEqual(empty.properties, {})
  assert.deepEqual(empty.required ?? [], [])
  assert.equal(empty.additionalProperties, false)
  assert.deepEqual(
    cli(
      ['query', 'audio-graph', '--stdin', '--input', 'packages/cli/examples/valley.levels.yaml'],
      1,
      JSON.stringify(edited),
    ).error.code,
    'audio.unknown',
  )
})
test('invalid graphs keep the diagnostic on the source and produce no pass-through schema', () => {
  const bad = audioGraph('Bad', speaker('out', mix('missing')))
  const failure = cli([...describe, '--stdin', '--emit', 'schema'], 1, JSON.stringify(bad))
  assert.equal(failure.error.code, 'audio.input')
  assert.deepEqual(failure.locations[0].source, ['parts', 0, 'input', 'inputs', 0])
  const raw = processRun(
    [...describe, '--stdin', '--emit', 'schema', '--pass-through'],
    JSON.stringify(bad),
  )
  assert.equal(raw.status, 1)
  assert.equal(raw.stdout, '')
  assert.match(raw.stderr, /audio.input/)
})
