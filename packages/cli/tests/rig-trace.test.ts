import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compileRig, rig } from '../../../src/engine/animation/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { processRun, root } from './process.js'
import { project } from './sessions.js'

const example = (file: string) => readFileSync(root + 'packages/cli/examples/' + file, 'utf8')
const body = example('walker.skeleton.yaml')
const walk = rig(parse(body), parse(example('stride.clip.yaml')))
const gait = rig(
  parse(body.replace('clearance', 'heel').replace('pitch', 'angle')),
  parse(example('gait.blendTree.yaml')),
)
const args = ['trace', 'rig', '-f', 'body.json', '--joint', 'Toe', '--timeline', '-']
const registry = createRegistry()
const command = parseArgv(args, registry, 'track', root).command
const fake = (input: unknown, rows: unknown): Environment => ({
  project: root,
  permissions: ['read', 'filesystem'],
  read: async (file) => {
    assert.equal(file, 'body.json')
    return JSON.stringify(input)
  },
  stdin: async () => JSON.stringify(rows),
})
test('trace retains order, revisits poses and snapshots the named joint from each buffer update', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'body.json'), JSON.stringify(walk))
  const rows = [{ at: '250ms' }, { at: 0 }, { at: '250ms' }, { at: 0.75 }]
  const answer = call(args, 0, stringify(rows)).value
  assert.equal(answer.id, 'Toe')
  assert.deepEqual(answer.space, walk.skeleton.space)
  const plan = compileRig(walk)
  assert.deepEqual(
    answer.frames,
    [0.25, 0, 0.25, 0.75].map((time) => ({ time, ...unwrap(plan.read(time)).joints.Toe })),
  )
  assert.notDeepEqual(answer.frames[0], answer.frames[1])
  const raw = processRun([...args, '--project', dir, '--pass-through'], JSON.stringify(rows))
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), answer)
})
test('a timeline accepts independent speed expressions at the same time and resets the default at each row', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'body.json'), JSON.stringify(gait))
  const rows = [
    { at: '500ms', driver: { kind: 'convert', source: quantity('km/h', 18), to: 'm/s' } },
    { at: 0.5, driver: quantity('m/s', 7) },
    { at: 0.5 },
  ]
  const input = JSON.stringify(rows)
  const response = call([...args, '--request-id', 'track'], 0, input)
  const runtime = { ...fake(gait, rows), project: dir }
  const actual = await execute(
    { ...command, context: { ...command.context, project: dir } },
    runtime,
    registry,
  )
  assert.deepEqual(actual, response)
  const plan = compileRig(gait as unknown)
  assert.deepEqual(
    response.value.frames,
    [5, 7, 0].map((speed) => {
      const driver = quantity('m/s', speed)
      return { time: 0.5, driver, ...unwrap(plan.read(0.5, driver)).joints.Toe }
    }),
  )
})
test('a failure in the middle returns one issue with the timeline location and no partial frame list', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'body.json'), JSON.stringify(gait))
  const rows = [{ at: '1s' }, { at: '0s', driver: quantity('s', 3) }, { at: '2s' }]
  const text = stringify(rows)
  const failure = call(args, 1, text)
  assert.equal(failure.error.code, 'unit.mismatch')
  assert.deepEqual(failure.error.path, ['driver', 'unit'])
  assert.deepEqual(failure.locations[0].source, [1, 'driver', 'unit'])
  assert.equal(text.slice(failure.locations[0].start.offset, failure.locations[0].end.offset), 's')
  assert.ok(!('value' in failure))
  const wrong = call(args, 1, JSON.stringify([{ at: 0 }, { at: '1.3us' }]))
  assert.equal(wrong.error.code, 'time.invalid')
  assert.deepEqual(wrong.locations[0].source, [1, 'at'])
  await writeFile(join(dir, 'body.json'), JSON.stringify(walk))
  const extra = call(args, 1, text)
  assert.equal(extra.error.code, 'animation.driver')
  assert.deepEqual(extra.locations[0].source, [1, 'driver'])
})
test('timeline bounds, cancellation, permissions and joint selection are enforced before publication', async () => {
  const ok = fake(walk, [{ at: '200ms' }])
  const never = async () => assert.fail('unexpected timeline read')
  for (const [env, code] of [
    [{ ...ok, permissions: ['read'], read: never, stdin: never }, 'permission.denied'],
    [fake(walk, []), 'schema.invalid'],
    [
      fake(
        walk,
        Array.from({ length: 4097 }, () => ({ at: 0 })),
      ),
      'schema.invalid',
    ],
    [fake(walk, [{ at: 0, unknown: true }]), 'schema.invalid'],
  ] as const) {
    const result = await execute(command, env, registry)
    if (result.ok) assert.fail('unexpected success')
    assert.equal(result.error.code, code)
  }
  const bad = await execute(
    { ...command, arguments: { ...command.arguments, joint: 'Hip' } },
    { ...ok, stdin: never },
    registry,
  )
  if (bad.ok) assert.fail('unknown joint')
  assert.equal(bad.error.code, 'joint.missing')
  const controller = new AbortController()
  const cancelled = await execute(
    command,
    {
      ...ok,
      signal: controller.signal,
      stdin: async () => {
        setTimeout(() => controller.abort(), 0)
        return JSON.stringify(Array.from({ length: 1024 }, (_, at) => ({ at })))
      },
    },
    registry,
  )
  if (cancelled.ok) assert.fail('continued after cancellation')
  assert.equal(cancelled.error.code, 'command.cancelled')
})
