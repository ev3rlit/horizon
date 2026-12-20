import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  blendAt,
  blendTree,
  compileBlendTree,
  compileBlendTreeResult,
  channel,
  clip,
  keyframe,
  pingPong,
  track,
  inspectBlendTree,
} from '../../../src/engine/animation/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { quantity, convert } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, root, processRun } from './process.js'

const file = 'packages/cli/examples/gait.blendTree.yaml'
const source = ['blend-tree', '-f', file]
function pose(lift: number, angle: number, reverse = false) {
  const heel = channel(
    'heel',
    pingPong(
      track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(0.5), quantity('m', lift))),
    ),
  )
  const pitch = channel(
    'angle',
    track(
      'deg',
      keyframe(seconds(0), quantity('deg', angle)),
      keyframe(seconds(1), quantity('deg', angle)),
    ),
  )
  return reverse ? clip(pitch, heel) : clip(heel, pitch)
}
const speed = (x: number) => quantity('m/s', x)
const idle = blendAt(speed(0), pose(0, -10))
const walk = blendAt(convert(quantity('km/h', 10.8), 'm/s'), pose(0.125, 20, true))
const run = blendAt(speed(7), pose(0.375, 60))
const gait = blendTree('m/s', idle, walk, run)
const plan = compileBlendTree(gait)
const json = (v: unknown) => JSON.stringify(v)
function inspector(...args: string[]) {
  const run = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(run.status, 0, run.stdout + run.stderr)
  return JSON.parse(run.stdout)
}
test('a typed speed axis preserves the original measurements and agrees with the inspector on first and interior poses', () => {
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), gait)
  const result = cli(['validate', ...source]).value
  assert.deepEqual(result, { kind: 'blendTree', valid: true, ...inspectBlendTree(plan) })
  const checked = processRun(['validate', ...source, '--pass-through'])
  assert.equal(checked.status, 0, checked.stderr)
  assert.deepEqual(JSON.parse(checked.stdout), gait)
  assert.deepEqual(
    cli(['compile', 'blend-trees', '--stdin'], 0, checked.stdout).value,
    inspector(file, '--ir'),
  )
  assert.deepEqual(cli(['get', 'schema', 'blend-tree']).value, inspector('--schema=blendTree'))
  assert.deepEqual({ ok: true, ...cli(['inspect', ...source]).value }, inspector(file))
  const current = cli(['inspect', ...source, '--at', '500ms', '--driver', '5', '--read-only']).value
  assert.deepEqual({ ok: true, ...current }, inspector(file, '--driver=5', '--at=500ms'))
  assert.deepEqual(current.pose, { heel: quantity('m', 0.25), angle: quantity('deg', 40) })
})

test('clamping, exact stops, reversed channel order, and clock folding agree with direct evaluation and a piecewise reference', async () => {
  const registry = createRegistry()
  const text = json(gait)
  for (const d of [-1, 0, 1.5, 2.999999, 3, 3.000001, 5, 7, 100]) {
    for (const t of [0.75, 0.5, 0, 1.25, 0.25]) {
      const request = parseArgv(
        ['query', ...source, '--driver', String(d), '--at', String(t)],
        registry,
        'gait',
      ).command
      const answer = await execute(
        request,
        { project: '.', permissions: ['read', 'filesystem'], read: async () => text },
        registry,
      )
      assert.ok(answer.ok, json(answer))
      const expected = unwrap(plan.read(t, speed(d)))
      assert.deepEqual(answer.value, expected)
      assert.deepEqual(Object.keys(expected), ['heel', 'angle'])
      const x = Math.max(0, Math.min(d, 7))
      const height = x <= 3 ? (x / 3) * 0.125 : 0.125 + ((x - 3) / 4) * 0.25
      assert.ok(Math.abs(expected.heel.value - height * (1 - Math.abs(2 * (t % 1) - 1))) < 1e-14)
      assert.ok(Math.abs(expected.angle.value - (-10 + 10 * x)) < 1e-12)
    }
  }
})
test('a driver expression is evaluated with its units and a selected channel can feed another command', () => {
  const query = ['query', ...source, '--at', '0.5s', '--measure', '-', '--channel', 'heel']
  const drive = convert(quantity('km/h', 10.8), 'm/s')
  const selected = processRun([...query, '--pass-through'], json(drive))
  assert.equal(selected.status, 0, selected.stderr)
  assert.deepEqual(JSON.parse(selected.stdout), quantity('m', 0.125))
  assert.deepEqual(cli(['query', 'measure', '--stdin'], 0, selected.stdout).value, quantity('m', 0.125))
  const wrong = cli(query, 1, stringify(quantity('km/h', 10.8)))
  assert.equal(wrong.error.code, 'unit.mismatch')
  assert.deepEqual(wrong.error.path, ['driver', 'unit'])
  assert.equal(wrong.locations[0].file, '-')
  assert.deepEqual(wrong.locations[0].source, ['unit'])
  assert.equal(cli([...query, '--driver', '3'], 1).error.code, 'input.conflict')
  assert.equal(
    cli(['query', ...source, '--at', '1', '--driver', '5', '--channel', 'toString'], 1).error.code,
    'channel.missing',
  )
})

test('stop order, channel contracts and incompatible measurements retain the original nested failure paths', () => {
  const broken = structuredClone(walk)
  broken.clip.channels.splice(0, 1)
  const foreign = {
    ...walk,
    clip: {
      ...walk.clip,
      channels: walk.clip.channels.map((c, i) => (i ? c : { ...c, id: 'unknown' })),
    },
  }
  const wrong = blendAt(quantity('km/h', 10.8), walk.clip)
  for (const next of [idle, broken, foreign, wrong]) {
    const data = { ...gait, stops: [idle, next] }
    const bad = compileBlendTreeResult(data)
    assert.ok(!bad.ok)
    const failed = cli(['inspect', 'blend-tree', '--stdin'], 1, json(data))
    assert.deepEqual(failed.error, bad.error)
    assert.deepEqual(failed.locations[0].source, bad.error.path)
  }
})
