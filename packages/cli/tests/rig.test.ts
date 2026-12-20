import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { compileRig, inspectRig, rig } from '../../../src/engine/animation/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const examples = 'packages/cli/examples/'
const walker = examples + 'walker.skeleton.yaml'
const stride = examples + 'stride.clip.yaml'
const gait = examples + 'gait.blendTree.yaml'
const load = (name: string) => readFileSync(root + name, 'utf8')
const body = parse(load(walker))
const adapted = parse(load(walker).replace('clearance', 'heel').replace('pitch', 'angle'))
const clip = parse(load(stride))
const tree = parse(load(gait))
const raw = JSON.stringify(rig(body, clip))
const driven = JSON.stringify(rig(adapted, tree))
const inspect = (...args: string[]) => {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}
test('create and compile a rig in a pipeline, inspect a frame and compare with the public inspector', async (t) => {
  const { dir } = await project(t)
  const path = join(dir, 'rig.json')
  const create = processRun(['create', 'rig', '-f', walker, '--motion', stride, '--pass-through'])
  assert.equal(create.status, 0, create.stderr)
  assert.deepEqual(JSON.parse(create.stdout), JSON.parse(raw))
  await writeFile(path, create.stdout)
  const plan = compileRig(JSON.parse(raw))
  const args = ['rig', '--stdin']
  assert.deepEqual(cli(['get', 'schema', 'rig']).value, inspect('--schema=rig'))
  assert.deepEqual(cli(['validate', ...args], 0, raw).value, {
    valid: true,
    kind: 'rig',
    ...inspectRig(plan),
  })
  assert.deepEqual(cli(['compile', ...args], 0, raw).value, inspect(path, '--ir'))
  for (const [key, value] of Object.entries({
    bindings: plan.bindings,
    rest: plan.rest,
    skeleton: body,
    motion: clip,
  })) {
    assert.deepEqual(cli(['compile', ...args, '--emit', key], 0, raw).value, value)
  }
  const { ok, ...expected } = inspect(path, '--at=250ms')
  assert.equal(ok, true)
  assert.deepEqual(cli(['inspect', ...args, '--at', '250ms'], 0, raw).value, expected)
  const pose = cli(['query', 'clip', '-f', stride, '--at', '250ms']).value
  const split = cli(
    ['query', 'skeleton', '-f', walker, '--pose', '-', '--joint', 'Toe'],
    0,
    JSON.stringify(pose),
  ).value
  const query = processRun(['query', ...args, '--at', '250ms', '--joint', 'Toe', '--pass-through'], raw)
  assert.equal(query.status, 0, query.stderr)
  assert.deepEqual(JSON.parse(query.stdout), split)
  assert.equal(readFileSync(path, 'utf8'), create.stdout)
})

test('a driven rig follows channel names through reordered stops, signed speeds, units and defaults', async (t) => {
  const { dir } = await project(t)
  const file = join(dir, 'gait.json')
  await writeFile(file, driven)
  const plan = compileRig(JSON.parse(driven))
  const query = ['query', 'rig', '--stdin', '--at', '500ms']
  const args = ['inspect', 'rig', '--stdin', '--at', '500ms', '--driver', '5']
  const { ok, ...expected } = inspect(file, '--at=500ms', '--driver=5')
  assert.equal(ok, true)
  assert.deepEqual(cli(args, 0, driven).value, expected)
  const made = cli(['create', 'rig', '--stdin', '--motion', gait], 0, JSON.stringify(adapted)).value
  assert.deepEqual(made, plan.ir)
  assert.deepEqual(
    cli(['preview', 'source', '--stdin', '--at', '500ms'], 0, driven).value.posture.pose,
    cli(query, 0, driven).value,
  )
  assert.deepEqual(
    cli([...query, '--driver', '-1'], 0, driven).value,
    unwrap(plan.read(0.5, quantity('m/s', -1))),
  )
  const request = [
    'query',
    'rig',
    '-f',
    'gait.json',
    '--at',
    '500ms',
    '--measure',
    '-',
    '--joint',
    'Toe',
    '--project',
    dir,
    '--request-id',
    'toe',
  ]
  const speed = JSON.stringify({ kind: 'convert', source: quantity('km/h', 18), to: 'm/s' })
  const registry = createRegistry()
  const answer = await execute(
    parseArgv(request, registry, 'toe', root).command,
    localEnvironment(dir, { stdin: async () => speed }),
    registry,
  )
  const response = cli(request, 0, speed)
  assert.deepEqual(answer, response)
  assert.deepEqual(response.value, { space: adapted.space, id: 'Toe', ...expected.pose.joints.Toe })
  const complete = processRun([
    'complete',
    '--project',
    dir,
    '--',
    'query',
    'rig',
    '-f',
    'gait.json',
    '--project',
    dir,
    '--joint',
    'T',
  ])
  assert.equal(complete.stdout, 'Toe\n')
})
test('replace exactly one side of a rig and resolve linking diagnostics to its owner', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'step.json'), raw)
  await writeFile(join(dir, 'walker.yaml'), load(walker))
  await writeFile(join(dir, 'stride.yaml'), load(stride))
  const updated = { ...body, space: { id: 'Foot', unit: 'm' } }
  const replace = ['compose', 'rig', '-f', 'step.json']
  const moved = call([...replace, '--skeleton', '-'], 0, JSON.stringify(updated)).value
  assert.deepEqual(moved, rig(updated, clip))
  assert.deepEqual(call([...replace, '--motion', 'stride.yaml']).value, JSON.parse(raw))
  assert.equal(call(replace, 1).error.code, 'input.required')
  assert.equal(
    call([...replace, '--skeleton', '-', '--motion', 'stride.yaml'], 1).error.code,
    'input.conflict',
  )
  const missing = call(['create', 'rig', '-f', 'walker.yaml', '--motion', '-'], 1, JSON.stringify(tree))
  assert.equal(missing.error.code, 'animation.missingInput')
  assert.deepEqual(missing.error.path, ['skeleton', 'joints', 1, 'steps', 1, 'value', 'id'])
  assert.deepEqual(missing.locations[0].source, missing.error.path.slice(1))
  assert.equal(missing.locations[0].file, 'walker.yaml')
  const wrong = load(stride).replaceAll('unit: m,', 'unit: cm,').replace('unit: m\n', 'unit: cm\n')
  const mismatch = call([...replace, '--motion', '-'], 1, wrong)
  assert.equal(mismatch.error.code, 'unit.mismatch')
  assert.deepEqual(mismatch.error.path, ['motion', 'channels', 0, 'track', 'unit'])
  assert.deepEqual(mismatch.locations[0].source, mismatch.error.path.slice(1))
  assert.equal(mismatch.locations[0].file, '-')
  const kept = call([...replace, '--motion', '-'], 1, JSON.stringify(tree))
  assert.deepEqual(kept.locations[0].source, missing.error.path)
  assert.equal(kept.locations[0].file, 'step.json')
  assert.equal(readFileSync(join(dir, 'step.json'), 'utf8'), raw)
})
test('invalid or incompatible rig operands fail before consuming unrelated driver input', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'clock.json'), JSON.stringify(quantity('s', 2)))
  const query = ['query', 'rig', '--stdin']
  const bad = call([...query, '--measure', 'clock.json'], 1, driven)
  assert.equal(bad.error.code, 'unit.mismatch')
  assert.deepEqual(bad.error.path, ['driver', 'unit'])
  assert.equal(bad.locations[0].file, 'clock.json')
  assert.deepEqual(bad.locations[0].source, ['unit'])
  assert.equal(
    call([...query, '--measure', 'clock.json', '--driver', '5'], 1, driven).error.code,
    'input.conflict',
  )
  assert.equal(call([...query, '--measure', 'never.json'], 1, raw).error.code, 'animation.option')
  assert.equal(call([...query, '--driver', '0'], 1, raw).error.code, 'animation.option')
  assert.equal(
    call([...query, '--joint', 'Hip', '--measure', 'never.json'], 1, driven).error.code,
    'joint.missing',
  )
  assert.equal(call(['create', 'rig', '--stdin', '--motion', '-'], 1).error.code, 'input.conflict')
})
