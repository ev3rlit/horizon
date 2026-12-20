import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { project } from './sessions.js'
import { parse } from 'yaml'
import {
  compileRig,
  clip,
  channel,
  track,
  keyframe,
  constrain,
  drive,
  joint,
  offset,
  reach,
  rig,
  skeleton,
  slide,
  space,
  twoBone,
} from '../../../src/engine/animation/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { unwrap } from '../src/index.js'
import { cli, processRun, root } from './process.js'

const file = 'packages/cli/examples/grab.rig.yaml'
const raw = readFileSync(root + file, 'utf8')
const body = skeleton(
  space('Deck', 'm'),
  joint('Shoulder', null),
  joint('Elbow', 'Shoulder', offset('m', 1, 0, 0)),
  joint('Wrist', 'Elbow', offset('m', 1, 0, 0)),
  joint('Handle', null, slide('x', drive('travel', 'm'))),
)
const motion = clip(
  channel(
    'travel',
    track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(1), quantity('m', 4))),
  ),
)
const arm = twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const grab = constrain(rig(body, motion), reach(arm, 'Handle', 'clamp'))
const plan = compileRig(grab)
const args = ['rig', '-f', file]

test('inspect --trace reports the inspector plan and solve result for reaching and clamping', () => {
  assert.deepEqual(parse(raw), grab)
  const plain = cli(['inspect', ...args, '--at', '750ms']).value
  assert.ok(!('constraints' in plain))
  for (const [time, status, x, residual] of [
    [0.25, 'reached', 1, 0],
    [0.75, 'clamped', 2, 1],
  ] as const) {
    const at = time * 1000 + 'ms'
    const source = processRun([file, '--at=' + at, '--trace'], '', [
      '--import',
      'tsx',
      'scripts/inspect-game.ts',
    ])
    assert.equal(source.status, 0, source.stderr || source.stdout)
    const { ok, ...expected } = JSON.parse(source.stdout)
    assert.equal(ok, true)
    const report = cli(['inspect', ...args, '--trace', '--at', at, '--read-only']).value
    assert.deepEqual(report, expected)
    const direct = unwrap(plan.trace(time))
    assert.deepEqual(report.pose, direct.pose)
    assert.deepEqual(report.constraints, { steps: plan.constraints, results: direct.constraints })
    assert.equal(report.constraints.results[0].status, status)
    assert.equal(report.constraints.results[0].residual, residual)
    assert.equal(report.pose.joints.Wrist.position[0], x)
    if (time === 0.75) assert.deepEqual(plain.pose, report.pose)
  }
  assert.deepEqual(cli(['compile', ...args, '--emit', 'constraints']).value, grab.constraints)
  assert.deepEqual(cli(['compile', ...args, '--emit', 'steps']).value, plan.constraints)
})

test('constraint failures preserve the authored target in a trace or in any row of a buffered path', async (t) => {
  const strict = raw.replace('outside: clamp', 'outside: reject')
  const source = ['rig', '--stdin', '--trace', '--at', '750ms']
  const error = cli(['inspect', ...source], 1, strict)
  assert.equal(error.error.code, 'animation.unreachable')
  assert.deepEqual(error.error.context, { minimum: 0, maximum: 2, distance: 3, residual: 1 })
  assert.deepEqual(error.locations[0].source, ['constraints', 0, 'target'])
  assert.equal(strict.slice(error.locations[0].start.offset, error.locations[0].end.offset), 'Handle')
  const times = JSON.stringify([{ at: 0.25 }, { at: 0.75 }, { at: 0.25 }])
  const path = cli(['trace', ...args, '--joint', 'Wrist', '--timeline', '-'], 0, times).value
  assert.deepEqual(
    path.frames.map((f: { position: number[] }) => f.position[0]),
    [1, 2, 1],
  )
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'strict.yaml'), strict)
  const failed = call(
    ['trace', 'rig', '-f', 'strict.yaml', '--joint', 'Wrist', '--timeline', '-'],
    1,
    times,
  )
  assert.equal(failed.error.code, error.error.code)
  assert.deepEqual(failed.observed, { sample: 1, time: 0.75 })
  assert.equal(failed.locations[0].file, 'strict.yaml')
  assert.deepEqual(failed.locations[0].source, error.locations[0].source)
  assert.ok(!('value' in failed))
  const chain = structuredClone(grab)
  chain.constraints![0].target = 'Wrist'
  const circular = cli(['validate', 'rig', '--stdin'], 1, JSON.stringify(chain))
  assert.equal(circular.error.code, 'animation.constraintCycle')
  assert.deepEqual(circular.locations[0].source, ['constraints', 0, 'target'])
  const conflict = cli(
    ['compile', 'rig', '--stdin'],
    1,
    JSON.stringify(constrain(grab, reach(arm, 'Handle'))),
  )
  assert.equal(conflict.error.code, 'animation.constraintConflict')
  assert.deepEqual(conflict.locations[0].source, ['constraints', 1, 'chain', 'root'])
  assert.equal(readFileSync(root + file, 'utf8'), raw)
})
test('a rig without constraints has an empty execution plan only when trace was requested', () => {
  const plain = JSON.stringify(rig(body, motion))
  const reported = cli(['inspect', 'rig', '--stdin', '--trace'], 0, plain).value
  assert.deepEqual(reported.constraints, { steps: [], results: [] })
  assert.deepEqual(cli(['compile', 'rig', '--stdin', '--emit', 'constraints'], 0, plain).value, [])
  assert.deepEqual(cli(['compile', 'rig', '--stdin', '--emit', 'steps'], 0, plain).value, [])
})
