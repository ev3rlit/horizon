import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  compileInspector,
  fieldInspector,
  inspector,
  labels,
  readout,
  removeReadout,
  replaceReadout,
  surfaceInspector,
  valueAt,
} from '../../../src/engine/inspection/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const valve = readout(
  'gate',
  '출구',
  '문 ',
  labels(valueAt('gates', 1, 'open'), { false: '닫힘', true: '열림' }),
  '!',
)
const count = readout('count', '사람 수', valueAt('inside'), ' / ', valueAt('capacity'))
const base = inspector('Shelter', inspector('Doors', valve), count)
const replacement = readout('gate', '비상구', valueAt('emergency'))
const row = ['create', 'readout', 'gate', '--label', '출구']
const select = [
  '--path',
  '["gates",1,"open"]',
  '--labels',
  '{"false":"닫힘","true":"열림"}',
  '--prefix',
  '문 ',
  '--suffix',
  '!',
]
const compose = ['compose', 'inspection', '-f', 'base.yaml']

test('author single selectors or compound readouts and forward them into reusable engine declarations', async (t) => {
  const { dir, call } = await project(t)
  const raw = processRun([...row, ...select, '--pass-through', '--workspace'])
  assert.equal(raw.status, 0, raw.stderr)
  assert.equal(raw.stderr, '')
  assert.deepEqual(JSON.parse(raw.stdout), valve)
  const created = call(['create', 'inspection', 'Doors', '--with', '-'], 0, raw.stdout).value
  assert.deepEqual(created, inspector('Doors', valve))
  const compound = cli([
    'create',
    'readout',
    'count',
    '--label',
    '사람 수',
    '--content',
    JSON.stringify(count.content),
  ]).value
  assert.deepEqual(compound, count)
  const panel = call(
    ['create', 'inspection', 'Shelter', '--with', '-'],
    0,
    stringify([created, compound]),
  ).value
  assert.deepEqual(panel, base)
  await writeFile(join(dir, 'base.yaml'), stringify(panel))
  const input = { gates: [{}, { open: false }], inside: 4, capacity: 12 }
  const answer = call(
    ['query', 'inspection', '-f', 'base.yaml', '--input', '-'],
    0,
    JSON.stringify(input),
  ).value
  assert.deepEqual(
    answer.map((x: { value: string }) => x.value),
    ['문 닫힘!', '4 / 12'],
  )
  assert.deepEqual(call(['get', 'readouts', '-f', 'base.yaml']).value, [valve, count])
  assert.deepEqual(call(['export', 'readout', 'gate', '-f', 'base.yaml']).value, valve)
  assert.deepEqual(cli(['create', 'inspection', 'Empty']).value, inspector('Empty'))
})
test('replace, remove and re-add rows across inspector boundaries while preserving origins and order', async (t) => {
  const { dir, flags, call } = await project(t)
  const original = stringify(base)
  await writeFile(join(dir, 'base.yaml'), original)
  const edited = call([...compose, '--replace', '-', '--read-only'], 0, stringify(replacement)).value
  assert.deepEqual(edited, inspector(base.id, base.parts, replaceReadout(replacement)))
  assert.deepEqual(
    call(['export', 'readout', 'gate', '--stdin'], 0, JSON.stringify(edited)).value,
    replacement,
  )
  const fragment = inspector('Changes', replaceReadout(replacement), removeReadout('gate'))
  const again = call([...compose, '--with', '-'], 0, stringify([fragment, valve])).value
  assert.deepEqual(again, inspector(base.id, base.parts, fragment, valve))
  assert.deepEqual(call(['get', 'readout', '--stdin'], 0, stringify(again)).value, [count, valve])
  const removed = call([...compose, '--remove', 'gate']).value
  assert.deepEqual(compileInspector(removed).steps.at(-1), {
    kind: 'remove',
    id: 'gate',
    source: ['parts', 2],
    previous: ['parts', 0, 'parts', 0],
  })
  assert.equal(
    call(['export', 'readout', 'gate', '--stdin'], 1, stringify(removed)).error.code,
    'readout.missing',
  )
  assert.equal(
    processRun(['complete', ...flags, '--', ...compose, '--remove', '']).stdout,
    'count\ngate\n',
  )
  assert.equal(await readFile(join(dir, 'base.yaml'), 'utf8'), original)
})
test('engine field and surface presets remain nested, composable and addressable', () => {
  for (const [name, preset] of [
    ['field', fieldInspector()],
    ['surface', surfaceInspector()],
  ] as const) {
    const decorated = readout('frame', '공간', valueAt('lattice', 'space', 'id'))
    const panel = cli(
      ['create', 'inspection', 'Terrain', '--base', name, '--with', '-'],
      0,
      stringify(replaceReadout(decorated)),
    ).value
    assert.deepEqual(panel, inspector('Terrain', preset, replaceReadout(decorated)))
    const rows = cli(['get', 'readouts', '--stdin'], 0, JSON.stringify(panel)).value
    assert.equal(rows.length, compileInspector(preset).rows.length)
    assert.deepEqual(rows[0], decorated)
    assert.deepEqual(rows[1], fieldInspector().parts[1])
  }
})
test('fail before reading contradictory operands, preserve engine diagnostics on the contributing source', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'base.yaml'), stringify(base))
  const bad = readout('missing', '오류', '-')
  const unknown = call([...compose, '--replace', '-'], 1, stringify(bad))
  assert.equal(unknown.error.code, 'inspector.unknown')
  assert.deepEqual(unknown.error.path, ['parts', 2, 'row', 'id'])
  assert.equal(unknown.locations[0].file, '-')
  assert.deepEqual(unknown.locations[0].source, ['id'])
  const dup = call([...compose, '--with', '-'], 1, stringify([bad, inspector('More', valve)]))
  assert.equal(dup.error.code, 'inspector.duplicate')
  assert.deepEqual(dup.error.context.previous, ['parts', 0, 'parts', 0])
  assert.deepEqual(dup.locations[0].source, [1, 'parts', 0, 'id'])
  const builtin = call(
    ['create', 'inspection', 'Test', '--base', 'field', '--with', '-'],
    1,
    stringify(fieldInspector().parts[0]),
  )
  assert.equal(builtin.error.code, 'inspector.duplicate')
  assert.deepEqual(builtin.locations[0].source, ['id'])
  const absent = call([...compose, '--remove', 'missing'], 1)
  assert.equal(absent.error.code, 'inspector.unknown')
  assert.equal(absent.locations, undefined)
  assert.equal(call([...compose, '--with', 'x', '--remove', 'count'], 1).error.code, 'input.conflict')
  assert.equal(
    call(['compose', 'inspection', '--stdin', '--replace', '-'], 1).error.code,
    'input.conflict',
  )
  for (const args of [
    [...row, ...select, '--content', '["more"]'],
    [...row, '--label', 'again'],
    [...row, '--path', '[]'],
    [...row, '--path', '[1,-1]'],
    [...row, '--content', '[]'],
    [...row, '--path', '["x"]', '--prefix', 'a'.repeat(4097)],
    [...row, '--content', '["a"]', '--prefix', 'b'],
    row,
    compose,
  ]) {
    assert.equal(call(args, 1).value, undefined)
  }
})
