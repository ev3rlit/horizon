import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  compileRig,
  drive,
  footIK,
  joint,
  offset,
  projectOn,
  reach,
  skeleton,
  twoBone,
} from '../../../src/engine/animation/index.js'
import { declarationWriter } from '../../../src/engine/authoring.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const read = (name: string) => parse(readFileSync(root + 'packages/cli/examples/' + name, 'utf8'))
const encode = declarationWriter('yaml')
const free = read('free-step.rig.yaml')
const ramp = read('ramp.surface.json')
const foot = footIK(reach(twoBone('Hip', 'Knee', 'Ankle', 'z'), 'Guide'), ramp, drive('lift', 'm'))
const arm = projectOn(
  reach(twoBone('Arm', 'Elbow', 'Tip', 'z'), 'Ankle', 'clamp'),
  ramp,
  quantity('m', 0.1),
)
const both = {
  ...free,
  skeleton: skeleton(
    free.skeleton,
    joint('Arm', null, offset('m', 1, 0.5, 1)),
    joint('Elbow', 'Arm', offset('m', 1, 0, 0)),
    joint('Tip', 'Elbow', offset('m', 1, 0, 0)),
  ),
  constraints: [arm, foot],
}
const file = 'step.yaml'
const command = (index: string) => ['trace', 'constraint', index, '-f', file, '--timeline', '-']
const registry = createRegistry()
const rows = [{ at: '500ms' }, { at: 0 }, { at: '1s' }, { at: 0.5 }]
test('sample one constraint by declaration index when the solver runs another first, retaining its own contact and actual tip', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, file), unwrap(encode(both)))
  const plan = compileRig(both)
  assert.deepEqual(
    plan.constraints.map((s) => s.index),
    [1, 0],
  )
  for (const [index, tip, target] of [
    [0, 'Tip', 'Ankle'],
    [1, 'Ankle', 'Guide'],
  ] as const) {
    const argv = command(String(index))
    const answer = call([...argv, '--read-only'], 0, stringify(rows)).value
    const expected = [0.5, 0, 1, 0.5].map((time) => {
      const trace = unwrap(plan.trace(time))
      assert.deepEqual(
        trace.contacts?.map((c) => c.index),
        [1, 0],
      )
      return {
        time,
        tip: trace.pose.joints[tip],
        result: trace.constraints.find((x) => x.index === index),
        contact: trace.contacts!.find((c) => c.index === index),
      }
    })
    assert.deepEqual(answer, { space: plan.rest.space, index, tip, target, frames: expected })
    assert.deepEqual(answer.frames[0], answer.frames.at(-1))
    assert.deepEqual(
      JSON.parse(processRun([...argv, ...flags, '--pass-through'], JSON.stringify(rows)).stdout),
      answer,
    )
  }
  assert.equal(
    processRun(['complete', ...flags, '--', 'trace', 'constraint', '-f', file, '']).stdout,
    '0\n1\n',
  )
})
test('clamped and reached results on an unprojected chain carry no fictitious contact', () => {
  const args = [
    'trace',
    'constraint',
    '0',
    '-f',
    'packages/cli/examples/grab.rig.yaml',
    '--timeline',
    '-',
  ]
  const result = cli(args, 0, JSON.stringify([{ at: 0.25 }, { at: 0.75 }])).value
  assert.equal(result.tip, 'Wrist')
  assert.equal(result.target, 'Handle')
  assert.equal(result.frames[0].result.status, 'reached')
  assert.equal(result.frames[1].result.status, 'clamped')
  assert.equal(result.frames[1].result.residual, 1)
  assert.equal('contact' in result.frames[1], false)
  assert.deepEqual(result.frames[1].tip.position, [2, 0, 0])
})
test('failed trajectory reads point to the timeline or to the actual failing constraint and never publish a prefix', async (t) => {
  const { call, dir } = await project(t)
  const pose = structuredClone(both)
  pose.motion.channels[1].track.keys[1].value.value = -0.01
  await writeFile(join(dir, file), unwrap(encode(pose)))
  const rejected = call(command('0'), 1, stringify([{ at: 0 }, { at: 0.5 }, { at: 1 }]))
  assert.equal(rejected.error.code, 'animation.clearance')
  assert.deepEqual(rejected.observed, { sample: 1, time: 0.5 })
  assert.deepEqual(rejected.locations[0].source, ['constraints', 1, 'projection', 'clearance'])
  assert.equal(rejected.locations[0].file, file)
  assert.equal(rejected.value, undefined)
  const time = call(command('1'), 1, stringify([{ at: 0 }, { at: '1.3us' }]))
  assert.equal(time.error.code, 'time.invalid')
  assert.deepEqual(time.locations[0].source, [1, 'at'])
  assert.equal(time.locations[0].file, '-')
  const driver = call(command('1'), 1, stringify([{ at: 0, driver: quantity('m', 1) }]))
  assert.equal(driver.error.code, 'animation.driver')
  assert.deepEqual(driver.locations[0].source, [0, 'driver'])
  assert.equal(
    cli(['trace', 'constraint', '0', '--stdin', '--timeline', '-'], 1).error.code,
    'input.conflict',
  )
})
test('the largest supported contact timeline remains a single reusable document', async (t) => {
  const { dir, flags } = await project(t)
  await writeFile(join(dir, file), unwrap(encode(both)))
  const data = JSON.stringify(Array.from({ length: 4096 }, (_, i) => ({ at: (i % 1000) / 1000 })))
  const result = processRun([...command('1'), ...flags, '--pass-through'], data)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  assert.ok(Buffer.byteLength(result.stdout) <= 4 * 1024 * 1024)
  const { frames } = JSON.parse(result.stdout)
  assert.equal(frames.length, 4096)
  assert.deepEqual(frames.at(-1), frames[95])
})
test('reject missing constraints before reading the timeline, and honor cancellation before publication', async () => {
  const cmd = (id: string) => parseArgv(command(id), registry, 'contact').command
  const reads: string[] = []
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (name: string) => {
      reads.push(name)
      return JSON.stringify(both)
    },
    stdin: async () => {
      throw Error('unexpected timeline read')
    },
  }
  const absent = await execute(cmd('2'), host, registry)
  assert.ok(!absent.ok)
  assert.equal(absent.error.code, 'constraint.missing')
  assert.deepEqual(reads, [file])
  const controller = new AbortController()
  const answer = await execute(
    cmd('0'),
    {
      ...host,
      signal: controller.signal,
      stdin: async () => {
        setTimeout(() => controller.abort(), 0)
        return JSON.stringify(Array(4096).fill({ at: 0.5 }))
      },
    },
    registry,
  )
  assert.ok(!answer.ok)
  assert.equal(answer.error.code, 'command.cancelled')
})
