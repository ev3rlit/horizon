import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  audioGraph,
  bus,
  control,
  gain,
  looping,
  pan,
  mix,
  speaker,
} from '../../../src/engine/audio/index.js'
import { normalized, range } from '../../../src/engine/units/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { project } from './sessions.js'

const graph = audioGraph(
  'Harbor',
  bus(
    'pier',
    looping('bell'),
    pan(control('side', range('ratio', -1, 1))),
    gain(control('level', normalized())),
  ),
  speaker('room', mix('pier')),
)
const doc = {
  name: 'harbor.yaml',
  text: '# 🎶\r\n' + stringify(graph).replaceAll('\n', '\r\n'),
  format: 'yaml' as const,
}
const levels = { level: 0.3, side: -0.2 }
const route = ['source', '-f', doc.name, '--read-only']

test('the command response and Studio share graph links and controls in both file directions', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, doc.name), doc.text)
  const validated = call(['validate', ...route]).value
  assert.equal(validated.kind, 'audioGraph')
  assert.equal(validated.audioGraph.controls[0].value, undefined)
  const preview = call(['preview', ...route, '--controls', '-'], 0, JSON.stringify(levels))
  const core = reviewSource({ ...doc, controls: levels })
  if (!core.ok) assert.fail(core.error.code)
  const { ok: _, ...expected } = core
  assert.deepEqual(preview.value, expected)
  const schema = z.fromJSONSchema(
    call(['get', 'schema', 'response', '--resource', 'source', '--verb', 'preview']).value,
  )
  assert.deepEqual(schema.parse(preview), preview)
  preview.value.audioGraph.buses[0].stages[1].value.slot = -1
  assert.equal(schema.safeParse(preview).success, false)
  await writeFile(join(dir, 'knobs.yaml'), stringify(levels))
  const answer = call(
    ['preview', 'source', '--stdin', '--controls', 'knobs.yaml'],
    0,
    JSON.stringify(graph),
  ).value.audioGraph
  assert.deepEqual(
    answer.controls.map((c: { value: number }) => c.value),
    [-0.2, 0.3],
  )
  assert.equal(answer.output.source.file, '-')
})
test('a failed control points to a YAML scalar, and a bad edge stays in the graph source', async (t) => {
  const { dir, call } = await project(t)
  const raw = '# 🎚️\r\nlevel: 0.3\r\nside: 1.1\r\n'
  await writeFile(join(dir, 'knobs.yaml'), raw)
  await writeFile(join(dir, doc.name), doc.text)
  const preview = ['preview', ...route, '--controls', 'knobs.yaml']
  assert.equal(call([...preview, '--measure', 'missing.json'], 1).error.code, 'input.conflict')
  const result = call(preview, 1)
  assert.equal(result.error.code, 'audio.range')
  assert.deepEqual(result.error.path, ['controls', 'side'])
  const [at] = result.locations
  assert.equal(at.file, 'knobs.yaml')
  assert.deepEqual(at.source, ['side'])
  assert.equal(raw.slice(at.start.offset, at.end.offset), '1.1')
  await writeFile(join(dir, doc.name), doc.text.replace('- pier', '- absent'))
  const bad = call(preview, 1)
  assert.equal(bad.error.code, 'audio.input')
  assert.equal(bad.locations[0].file, doc.name)
  const foreign = call(['preview', 'source', '-f', 'game.yaml', '--controls', 'knobs.yaml'], 1)
  assert.equal(foreign.error.code, 'review.controls')
})
