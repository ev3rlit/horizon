import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import {
  compileClip,
  compileSkeleton,
  drive,
  inspectSkeleton,
  joint,
  offset,
  skeleton,
  slide,
  space,
  turn,
} from '../../../src/engine/animation/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/walker.skeleton.yaml'
const stride = 'packages/cli/examples/stride.clip.yaml'
const body = ['skeleton', '-f', file]
const walker = skeleton(
  space('Walker', 'm'),
  joint('Toe', 'Ankle', offset('m', 0, -0.08, 0.2)),
  joint(
    'Ankle',
    null,
    offset('m', 0, 0.08, 0),
    slide('y', drive('clearance', 'm')),
    turn('x', drive('pitch', 'deg')),
  ),
)
const plan = compileSkeleton(walker)
const clip = compileClip(parse(readFileSync(join(root, stride), 'utf8')))
const json = (value: unknown) => JSON.stringify(value)
const load = (args: string[], status = 0) => {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, status, result.stdout + result.stderr)
  return JSON.parse(result.stdout)
}
test('skeleton declarations, schema and rest pose agree with the public inspector including reverse parent order', () => {
  assert.deepEqual(parse(readFileSync(join(root, file), 'utf8')), walker)
  const { ok, ...expected } = load([file])
  assert.equal(ok, true)
  const report = cli(['inspect', ...body]).value
  assert.deepEqual(report, expected)
  assert.deepEqual(report.skeleton, inspectSkeleton(plan))
  assert.deepEqual(report.skeleton.order, ['Ankle', 'Toe'])
  assert.deepEqual(report.rest.joints.Toe.position, [0, 0, 0.2])
  assert.deepEqual(cli(['compile', ...body]).value, load([file, '--ir']))
  assert.deepEqual(cli(['get', 'schema', 'skeleton']).value, load(['--schema=skeleton']))
  assert.deepEqual(cli(['validate', ...body]).value, {
    kind: 'skeleton',
    valid: true,
    ...inspectSkeleton(plan),
  })
  assert.deepEqual(cli(['compile', ...body, '--emit', 'inputs']).value, plan.inputs)
  const pipeline = processRun(['validate', ...body, '--pass-through'])
  assert.equal(pipeline.status, 0, pipeline.stderr)
  assert.deepEqual(JSON.parse(pipeline.stdout), walker)
})
test('the clip pose passes through to the engine, inspector, SDK and a selected joint', async (t) => {
  const { dir } = await project(t)
  const original = readFileSync(root + file, 'utf8')
  const state = processRun(['query', 'clip', '-f', stride, '--at', '250ms', '--pass-through'])
  assert.equal(state.status, 0, state.stderr)
  const input = unwrap(clip.read(0.25))
  assert.deepEqual(JSON.parse(state.stdout), input)
  const poseFile = join(dir, 'pose.json')
  await writeFile(poseFile, state.stdout)
  const { ok, ...report } = load([file, '--pose=' + poseFile])
  assert.equal(ok, true)
  const expected = unwrap(plan.read({ pitch: quantity('deg', 5), clearance: quantity('m', 0.16) }))
  assert.deepEqual(report.pose, expected)
  assert.deepEqual(cli(['inspect', ...body, '--pose', '-'], 0, state.stdout).value, report)
  const selected = cli(['query', ...body, '--joint', 'Toe', '--pose', '-'], 0, state.stdout).value
  assert.deepEqual(selected, { space: walker.space, id: 'Toe', ...expected.joints.Toe })
  const raw = processRun(['query', ...body, '--pose', '-', '--pass-through'], state.stdout)
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), expected)
  const registry = createRegistry()
  const cmd = ['query', ...body, '--request-id', 'step', '--pose', '-']
  const answer = await execute(
    parseArgv(cmd, registry, 'step', root).command,
    localEnvironment(root, { stdin: async () => state.stdout }),
    registry,
  )
  assert.deepEqual(answer, cli(cmd, 0, state.stdout))
  assert.equal(readFileSync(root + file, 'utf8'), original)
  const angle = Math.PI / 36
  const [, y, z] = selected.position
  assert.ok(Math.abs(y - (0.24 - 0.08 * Math.cos(angle) - 0.2 * Math.sin(angle))) < 1e-12)
  assert.ok(Math.abs(z - (0.2 * Math.cos(angle) - 0.08 * Math.sin(angle))) < 1e-12)
})

test('pose failures point at the external quantity, while hierarchy failures and overflow stay on the joint step', async (t) => {
  const { dir, call } = await project(t)
  const name = 'steps.json'
  const current = unwrap(clip.read(0.25))
  const wrong = JSON.stringify({ ...current, pitch: quantity('rad', 1) }, null, 2)
  const absolute = join(dir, name)
  await writeFile(absolute, wrong)
  const reference = load([file, '--pose=' + absolute], 1)
  const failed = call(['query', 'skeleton', '--stdin', '--pose', name], 1, json(walker))
  assert.deepEqual(failed.error, reference.error)
  assert.equal(failed.error.code, 'unit.mismatch')
  const [where] = failed.locations
  assert.equal(where.file, name)
  assert.deepEqual(where.source, ['pitch', 'unit'])
  assert.equal(wrong.slice(where.start.offset, where.end.offset), '"rad"')
  assert.equal(where.start.offset, reference.locations[0].start.offset)
  const absent = cli(['query', ...body, '--pose', '-'], 1, '{}')
  assert.equal(absent.error.code, 'animation.missingInput')
  assert.equal(absent.locations[0].file, '-')
  assert.equal(
    cli(['query', ...body, '--pose', '-', '--joint', 'Missing'], 1, '{}').error.code,
    'joint.missing',
  )
  assert.equal(cli(['inspect', 'skeleton', '--stdin', '--pose', '-'], 1).error.code, 'input.conflict')
  const cyclic = skeleton(space('Walker', 'm'), joint('B', 'A'), joint('A', 'B'))
  const bad = cli(['compile', 'skeleton', '--stdin'], 1, json(cyclic))
  assert.equal(bad.error.code, 'animation.cycle')
  assert.equal(bad.locations[0].source.at(-1), 'parent')
  const overflow = skeleton(
    space('Walker', 'm'),
    joint('A', null, offset('m', Number.MAX_VALUE, 0, 0), slide('x', drive('step', 'm'))),
  )
  await writeFile(join(dir, 'move.json'), json(overflow))
  const stopped = call(
    ['query', 'skeleton', '-f', 'move.json', '--pose', '-'],
    1,
    json({ step: quantity('m', Number.MAX_VALUE) }),
  )
  assert.equal(stopped.error.code, 'math.nonFinite')
  assert.equal(stopped.locations[0].file, 'move.json')
  assert.deepEqual(stopped.locations[0].source, ['joints', 0, 'steps', 1])
  const names = processRun(['complete', '--', 'query', ...body, '--joint', 'T'])
  assert.equal(names.stdout, 'Toe\n')
})
