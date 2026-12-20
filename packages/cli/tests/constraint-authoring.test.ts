import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileRig,
  constrain,
  joint,
  offset,
  reach,
  rig,
  skeleton,
  twoBone,
} from '../../../src/engine/animation/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/grab.rig.yaml'
const source = readFileSync(root + file, 'utf8')
const grab = parse(source)
const chain = twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const follow = reach(chain, 'Handle', 'clamp')
const bare = rig(grab.skeleton, grab.motion)
const create = ['create', 'two-bone', '--root', 'Shoulder', '--hinge', 'Elbow', '--tip', 'Wrist']

test('create reusable two-bone chains and reach declarations, then link and export either part', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'free.json'), JSON.stringify(bare))
  const shape = processRun([...create, '--pole', 'y', '--pass-through', '--read-only'])
  assert.equal(shape.status, 0, shape.stderr)
  assert.deepEqual(JSON.parse(shape.stdout), chain)
  const result = processRun(
    ['create', 'reach', '--stdin', '--target', 'Handle', '--outside', 'clamp', '--pass-through'],
    shape.stdout,
  )
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), follow)
  assert.deepEqual(
    call(['compose', 'rig', '-f', 'free.json', '--with', '-'], 0, result.stdout).value,
    grab,
  )
  assert.deepEqual(cli(['get', 'constraints', '-f', file]).value, [follow])
  assert.deepEqual(cli(['export', 'constraint', '0', '-f', file]).value, follow)
  const extracted = cli(['export', 'constraint', '0', '-f', file, '--emit', 'chain']).value
  assert.deepEqual(extracted, chain)
  const strict = cli(
    ['create', 'constraint', '--stdin', '--target', 'Handle'],
    0,
    JSON.stringify(extracted),
  ).value
  assert.deepEqual(strict, reach(chain, 'Handle'))
  assert.equal(cli(['export', 'constraint', '1', '-f', file], 1).error.code, 'constraint.missing')
  assert.equal(processRun(['complete', '--', 'export', 'constraint', '-f', file, '']).stdout, '0\n')
  assert.equal(readFileSync(root + file, 'utf8'), source)
})
test('composing constraints in groups preserves declaration indices, while execution follows dependencies', async (t) => {
  const { dir, call } = await project(t)
  const left = twoBone('Left', 'Middle', 'Tip', 'z')
  const other = rig(
    skeleton(
      grab.skeleton,
      joint('Left', null, offset('m', 0.8, -0.5, 0)),
      joint('Middle', 'Left', offset('m', 1, 0, 0)),
      joint('Tip', 'Middle', offset('m', 1, 0, 0)),
    ),
    grab.motion,
  )
  const partner = reach(left, 'Wrist', 'clamp')
  await writeFile(join(dir, 'idle.json'), JSON.stringify(other))
  const group = call(
    ['compose', 'rig', '-f', 'idle.json', '--with', '-'],
    0,
    stringify([partner, follow]),
  ).value
  const expected = constrain(constrain(other, partner), follow)
  assert.deepEqual(group, expected)
  const plan = compileRig(expected)
  assert.deepEqual(
    plan.constraints.map(({ index, after }) => [index, after]),
    [
      [1, []],
      [0, [1]],
    ],
  )
  await writeFile(join(dir, 'other.json'), JSON.stringify(constrain(other, partner)))
  const two = call(
    ['compose', 'rig', '-f', 'other.json', '--with', '-'],
    0,
    JSON.stringify(follow),
  ).value
  assert.deepEqual(two, group)
  assert.deepEqual(
    call(['compile', 'rig', '--stdin', '--emit', 'steps'], 0, JSON.stringify(two)).value,
    plan.constraints,
  )
  const keep = call(['compose', 'rig', '-f', 'other.json', '--with', '-'], 0, '[]').value
  assert.deepEqual(keep, constrain(other, partner))
})
test('conflicts point to the appended constraint and incomplete chains are still extractable', async (t) => {
  const { dir, call } = await project(t)
  const compose = ['compose', 'rig', '--stdin', '--with', 'more.yaml']
  const operand = join(dir, 'more.yaml')
  const added = stringify([follow])
  await writeFile(operand, added)
  const conflict = call(compose, 1, source)
  assert.equal(conflict.error.code, 'animation.constraintConflict')
  assert.deepEqual(conflict.error.path, ['constraints', 1, 'chain', 'root'])
  assert.equal(conflict.locations[0].file, 'more.yaml')
  assert.deepEqual(conflict.locations[0].source, [0, 'chain', 'root'])
  assert.equal(
    added.slice(conflict.locations[0].start.offset, conflict.locations[0].end.offset),
    'Shoulder',
  )
  const broken = reach(chain, 'Missing')
  await writeFile(operand, stringify(broken))
  const incomplete = call(compose, 1, JSON.stringify(bare))
  assert.equal(incomplete.error.code, 'animation.joint')
  assert.deepEqual(incomplete.locations[0].source, ['target'])
  const draft = JSON.stringify(constrain(bare, broken))
  const first = call(['compose', 'rig', '--stdin', '--with', 'never-read.json'], 1, draft)
  assert.equal(first.error.code, 'animation.joint')
  assert.deepEqual(first.locations[0].source, ['constraints', 0, 'target'])
  assert.deepEqual(
    call(['export', 'constraint', '0', '--stdin', '--emit', 'chain'], 0, draft).value,
    chain,
  )
  const vector = cli([...create, '--vector', '[0,-2,0]']).value
  assert.deepEqual(vector, twoBone('Shoulder', 'Elbow', 'Wrist', [0, -2, 0]))
  assert.equal(cli([...create, '--vector', '[0,-2,0]', '--pole', 'x'], 1).error.code, 'input.conflict')
  assert.equal(cli(create, 1).error.code, 'input.required')
  assert.equal(call([...compose, '--skeleton', 'new.yaml'], 1).error.code, 'input.conflict')
  assert.equal(call(['compose', 'rig', '--stdin', '--with', '-'], 1).error.code, 'input.conflict')
})
