import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  audioGraph,
  bus,
  compileAudioGraph,
  control,
  gain,
  looping,
  mix,
  pan,
  removeBus,
  replaceBus,
  speaker,
} from '../../../src/engine/audio/index.js'
import { normalized } from '../../../src/engine/units/index.js'
import { milliseconds } from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/valley.audioGraph.yaml'
const from = ['-f', file]
const first = control('swell', normalized(), milliseconds(220))
const second = control('swell', normalized(), milliseconds(30))
const sound = bus('surface', looping('waves'), gain(first))
const split = bus('split', mix('surface'), pan(0.1), gain(second))
const base = audioGraph('Beach', sound, speaker('out', mix('surface')))
const sea = audioGraph(
  'Sea',
  base,
  split,
  bus('unused', looping('sand'), gain(control('noise', normalized()))),
  bus('old', looping('sand')),
  removeBus('old'),
  replaceBus(speaker('out', mix('split'))),
)
function forward(args: string[], input?: string) {
  const r = processRun([...args, '--read-only', '--pass-through'], input)
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}
test('rebuild a flat graph from the effective declarations, preserving the executable signal path and control order', async (t) => {
  const graph = parse(await readFile(root + file, 'utf8'))
  const buses = forward(['get', 'audio-buses', ...from])
  const out = forward(['export', 'audio-speaker', 'main', ...from])
  assert.deepEqual(JSON.parse(buses), [graph.parts[0].parts[0], graph.parts[1]])
  assert.deepEqual(JSON.parse(out), graph.parts[2].bus)
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'buses.json'), buses)
  const flat = call(
    ['create', 'audio-graph', 'Flat', '--with', 'buses.json', '--speaker', '-'],
    0,
    out,
  ).value
  const before = compileAudioGraph(graph)
  const after = compileAudioGraph(flat)
  assert.deepEqual(after.assets, before.assets)
  assert.deepEqual(after.output.inputs, before.output.inputs)
  assert.deepEqual(
    after.buses.map((b) => [b.input, b.stages]),
    before.buses.map((b) => [b.input, b.stages]),
  )
  const levels = parse(await readFile(root + 'packages/cli/examples/valley.levels.yaml', 'utf8'))
  assert.deepEqual(after.sample(levels), before.sample(levels))
  const stages = forward(['export', 'audio-bus', 'air', ...from, '--emit', 'stages'])
  assert.deepEqual(
    cli(['create', 'audio-bus', 'air', '--asset', 'wind', '--loop', '--with', '-'], 0, stages).value,
    graph.parts[0].parts[0],
  )
  const output = cli(['resolve', 'audio-speaker', 'main', ...from]).value
  assert.deepEqual(output.source, ['parts', 2, 'bus'])
  assert.equal(output.file, file)
})
test('find every use of one control across dependent buses with its own time constant and original address', () => {
  const input = stringify(sea)
  const read = (...args: string[]) => cli([...args, '--stdin'], 0, input).value
  assert.deepEqual(read('get', 'audio-controls'), [first])
  assert.deepEqual(read('export', 'audio-control', 'swell'), first)
  const at = read('resolve', 'audio-control', 'swell')
  assert.deepEqual(at.source, ['parts', 0, 'parts', 0, 'stages', 0, 'value'])
  const info = read('explain', 'audio-control', 'swell')
  assert.equal(info.slot, 0)
  assert.deepEqual(
    info.uses.map((u: { bus: string; stage: number; kind: string; control: unknown }) => [
      u.bus,
      u.stage,
      u.kind,
      u.control,
    ]),
    [
      ['surface', 0, 'gain', first],
      ['split', 1, 'gain', second],
    ],
  )
  assert.deepEqual(info.uses[0].source, at)
  assert.deepEqual(info.uses[1].source.source, ['parts', 1, 'stages', 1, 'value'])
  assert.deepEqual(read('get', 'audio-speakers'), [speaker('out', mix('split'))])
  assert.deepEqual(read('get', 'audio-buses'), [sound, split])
})
test('suggest reachable members and distinguish unused buses from removed declarations when editing', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, 'sea.yaml'), stringify(sea))
  const suggest = (words: string[]) => {
    const r = processRun(['complete', ...flags, '--', ...words, ''])
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim().split('\n').sort()
  }
  const args = ['-f', 'sea.yaml']
  for (const [kind, id, ids] of [
    ['audio-bus', 'unused', ['split', 'surface']],
    ['audio-speaker', 'surface', ['out']],
    ['audio-control', 'noise', ['swell']],
  ] as const) {
    const missing = call(['export', kind, id, ...args], 1)
    assert.equal(missing.error.code, kind.replace('-', '.') + '.missing')
    assert.deepEqual(missing.error.path, ['resource', 'id'])
    assert.deepEqual(suggest(['export', kind, ...args]), ids)
  }
  assert.deepEqual(suggest(['compose', 'audio-graph', ...args, '--remove']), [
    'out',
    'split',
    'surface',
    'unused',
  ])
  const removed = call(['compose', 'audio-graph', ...args, '--remove', 'unused']).value
  assert.deepEqual(compileAudioGraph(removed).unused, [])
})
