import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compileSkeleton, inspectSkeleton, rig } from '../../../src/engine/animation/index.js'
import { reviewer } from '../../../src/engine/review.js'
import { quantity } from '../../../src/engine/units/index.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

const example = (name: string) => readFileSync(root + 'packages/cli/examples/' + name, 'utf8')
const raw = example('walker.skeleton.yaml')
const body = parse(raw.replace('clearance', 'heel').replace('pitch', 'angle'))
const text =
  '\uFEFF# 🚶 관절\r\n' +
  stringify(rig(body, parse(example('gait.blendTree.yaml')))).replaceAll('\n', '\r\n')
const base = ['source', '--stdin', '--input-format', 'yaml']

test('a static skeleton reports its rest pose and declaration spans in source order', () => {
  const plan = compileSkeleton(parse(raw))
  const checked = cli(['validate', ...base], 0, raw).value
  assert.deepEqual(checked.skeleton, inspectSkeleton(plan))
  assert.ok(!('posture' in checked))
  const answer = cli(['preview', ...base, '--at', '2s'], 0, raw).value
  assert.equal(answer.kind, 'skeleton')
  assert.equal(answer.time, 0)
  assert.deepEqual(answer.posture.pose, plan.rest)
  assert.deepEqual(
    answer.posture.sources.map(
      ({ start, end }: { start: { offset: number }; end: { offset: number } }) =>
        raw.slice(start.offset, end.offset),
    ),
    ['Toe', 'Ankle'],
  )
})
test('preview a driven rig through the reviewer with an external measure and original UTF-16 spans', async (t) => {
  const { dir, call } = await project(t)
  const driver = quantity('m/s', 5)
  await writeFile(
    join(dir, 'speed.json'),
    JSON.stringify({ kind: 'convert', source: quantity('km/h', 18), to: 'm/s' }),
  )
  const request = { name: '-', format: 'yaml' as const, text, through: 0.5, driver }
  const expected = reviewer().preview(request)
  if (!expected.ok) assert.fail(JSON.stringify(expected.error))
  const { ok: _, ...review } = expected
  const answer = call(
    ['preview', ...base, '--at', '500ms', '--measure', 'speed.json', '--read-only'],
    0,
    text,
  ).value
  assert.deepEqual(answer, review)
  assert.ok(answer.posture)
  assert.equal(answer.posture.pose.joints.Ankle.position[1], 0.33)
  assert.ok(Math.abs(answer.posture.pose.joints.Toe.position[1] - 0.1401589226131739) < 1e-12)
  assert.deepEqual(answer.posture.sources[0].source, ['skeleton', 'joints', 0, 'id'])
  assert.equal(
    text.slice(answer.posture.sources[0].start.offset, answer.posture.sources[0].end.offset),
    'Toe',
  )
  const checked = call(['validate', ...base], 0, text).value
  assert.deepEqual(checked.rig, answer.rig)
  assert.ok(!('posture' in checked))
  assert.deepEqual(call(['preview', ...base], 0, text).value.posture.driver, quantity('m/s', 0))
})
test('driver issues project to the measure document without losing the engine path', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'duration.json'), JSON.stringify(quantity('s', 3)))
  const preview = ['preview', ...base, '--measure', 'duration.json']
  const issue = call(preview, 1, text)
  assert.equal(issue.error.code, 'unit.mismatch')
  assert.deepEqual(issue.error.path, ['driver', 'unit'])
  assert.deepEqual(issue.locations[0].source, ['unit'])
  assert.equal(issue.locations[0].file, 'duration.json')
  assert.equal(call(preview, 1, raw).error.code, 'review.driver')
})
test('navigation resolves the parent and the compatible channel in every clip of a driven rig', () => {
  const at = (token: string) => String(text.indexOf(token) + 1)
  const resolve = (token: string) => cli(['resolve', ...base, '--offset', at(token)], 0, text).value
  assert.deepEqual(resolve('Ankle')[0].path, ['skeleton', 'joints', 1, 'id'])
  const drives = resolve('heel')
  assert.deepEqual(
    drives.map((d: { path: unknown[] }) => d.path),
    [
      ['motion', 'stops', 0, 'clip', 'channels', 0, 'id'],
      ['motion', 'stops', 1, 'clip', 'channels', 1, 'id'],
      ['motion', 'stops', 2, 'clip', 'channels', 0, 'id'],
    ],
  )
  const choices = cli(['complete', ...base, '--offset', at('heel')], 0, text).value
  assert.deepEqual(
    choices.map((row: { label: string }) => row.label),
    ['heel'],
  )
})
