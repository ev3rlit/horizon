import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import {
  compileSkeleton,
  drive,
  joint,
  offset,
  skeleton,
  slide,
  space,
  turn,
} from '../../../src/engine/animation/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const json = (v: unknown) => JSON.stringify(v)
const example = 'packages/cli/examples/walker.skeleton.yaml'
const walker = parse(readFileSync(root + example, 'utf8'))
const frame = space('Walker', 'm')
const toe = joint('Toe', 'Ankle', offset('m', 0, -0.08, 0.2))
const ankle = joint(
  'Ankle',
  null,
  offset('m', 0, 0.08, 0),
  slide('y', drive('clearance', 'm')),
  turn('x', drive('pitch', 'deg')),
)
const start = ['create', 'skeleton', 'Walker', '--unit', 'm', '--stdin']

test('authoring can leave a parent unresolved until a later fragment supplies it, preserving all input order', async (t) => {
  const { call, dir } = await project(t)
  const child = cli(
    ['create', 'joint', 'Toe', '--parent', 'Ankle', '--stdin'],
    0,
    json(toe.steps[0]),
  ).value
  assert.deepEqual(child, toe)
  const part = cli(start, 0, json(child)).value
  assert.deepEqual(part, skeleton(frame, toe))
  const missing = cli(['validate', 'skeleton', '--stdin'], 1, json(part))
  assert.equal(missing.error.code, 'animation.parent')
  assert.deepEqual(missing.locations[0].source, ['joints', 0, 'parent'])
  const basic = cli(['create', 'joint', 'Ankle', '--stdin'], 0, json(ankle.steps.slice(0, 2))).value
  await writeFile(join(dir, 'ankle.json'), json(basic))
  const top = call(
    ['compose', 'joint', '-f', 'ankle.json', '--with', '-'],
    0,
    json(ankle.steps[2]),
  ).value
  assert.deepEqual(top, ankle)
  await writeFile(join(dir, 'foot.json'), json(part))
  const source = call(['compose', 'skeleton', '-f', 'foot.json', '--with', '-'], 0, json(top)).value
  assert.deepEqual(source, walker)
  assert.deepEqual(cli(start, 0, json([part, top])).value, walker)
  assert.deepEqual(compileSkeleton(source).order, ['Ankle', 'Toe'])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'foot.json'), 'utf8')), part)
})

test('joint declarations can be exported, listed and rebuilt before or after hierarchy validation', () => {
  const members = cli(['get', 'joints', '-f', example]).value
  assert.deepEqual(members, [toe, ankle])
  assert.deepEqual(cli(start, 0, json(members)).value, walker)
  const selected = ['export', 'joint', 'Ankle', '-f', example]
  assert.deepEqual(cli(selected).value, ankle)
  const steps = processRun([...selected, '--emit', 'steps', '--pass-through'])
  assert.equal(steps.status, 0, steps.stderr)
  assert.deepEqual(cli(['create', 'joint', 'Ankle', '--stdin'], 0, steps.stdout).value, ankle)
  assert.equal(cli(['export', 'joint', 'Missing', '-f', example], 1).error.code, 'joint.missing')
  assert.deepEqual(cli(['create', 'joint', 'Root']).value, joint('Root', null))
  const duplicate = skeleton(frame, toe, toe)
  assert.equal(
    cli(['export', 'joint', 'Toe', '--stdin'], 1, json(duplicate)).error.code,
    'joint.ambiguous',
  )
  const complete = processRun(['complete', '--', 'export', 'joint', '-f', example, 'A'])
  assert.equal(complete.stdout, 'Ankle\n')
})

test('assembly maps incompatible spaces, excessive steps and bad fragments back to the contributing input', async (t) => {
  const { dir, call } = await project(t)
  const base = skeleton(frame, toe)
  await writeFile(join(dir, 'foot.json'), json(base))
  const args = ['compose', 'skeleton', '-f', 'foot.json', '--with', 'extra.json']
  for (const [spaceId, unit, key, code] of [
    ['Crawler', 'm', 'id', 'animation.space'],
    ['Walker', 'cm', 'unit', 'unit.mismatch'],
  ] as const) {
    const other = skeleton(space(spaceId, unit), ankle)
    await writeFile(join(dir, 'extra.json'), json([joint('Hip', null), other]))
    const result = call(args, 1)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, ['parts', 2, 'space', key])
    assert.equal(result.locations[0].file, 'extra.json')
    assert.deepEqual(result.locations[0].source, [1, 'space', key])
  }
  await writeFile(join(dir, 'extra.json'), json(joint('Knee', null, ...Array(32).fill(ankle.steps[0]))))
  const error = call(['compose', 'joint', '-f', 'extra.json', '--with', '-'], 1, json(ankle.steps[0]))
  assert.equal(error.error.code, 'schema.invalid')
  assert.equal(error.locations[0].file, '-')
  const rows = Array.from({ length: 512 }, (_, i) => joint('Hip' + i, null))
  await writeFile(join(dir, 'extra.json'), json(rows))
  const full = call(args, 1)
  assert.equal(full.error.code, 'schema.invalid')
  assert.equal(full.locations[0].file, 'extra.json')
  assert.deepEqual(full.locations[0].source, [511])
  assert.equal(cli(['compose', 'skeleton', '--stdin', '--with', '-'], 1).error.code, 'input.conflict')
})
