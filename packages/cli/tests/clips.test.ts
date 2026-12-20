import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  channel,
  clip,
  compileClip,
  compileClipResult,
  inspectClip,
  keyframe,
  pingPong,
  track,
} from '../../../src/engine/animation/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, root, processRun } from './process.js'

const foot = channel(
  'clearance',
  pingPong(
    track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(0.25), quantity('m', 0.16))),
  ),
)
const angle = channel(
  'pitch',
  track('deg', keyframe(seconds(0), quantity('deg', -20)), keyframe(seconds(0.5), quantity('deg', 30))),
)
const stride = clip(foot, angle)
const plan = compileClip(stride)
const file = 'packages/cli/examples/stride.clip.yaml'
const source = ['clip', '-f', file]
function inspector(...args: string[]) {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return JSON.parse(result.stdout)
}

test('a mixed-unit stride keeps the two original durations, poses, schema and compiled IR', () => {
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), stride)
  const checked = cli(['validate', ...source]).value
  assert.deepEqual(checked, { valid: true, kind: 'clip', ...inspectClip(plan) })
  assert.equal(checked.duration, 0.5)
  const good = processRun(['validate', 'clip', '--stdin', '--pass-through'], stringify(stride))
  assert.equal(good.status, 0, good.stdout + good.stderr)
  assert.deepEqual(JSON.parse(good.stdout), stride)
  assert.deepEqual(cli(['compile', 'clips', '--stdin'], 0, good.stdout).value, inspector(file, '--ir'))
  assert.deepEqual(cli(['get', 'schema', 'clip']).value, inspector('--schema=clip'))
  const now = cli(['inspect', ...source, '--at', '250ms', '--read-only']).value
  assert.deepEqual({ ok: true, ...now }, inspector(file, '--at=250ms'))
  assert.deepEqual(now.pose, { clearance: quantity('m', 0.16), pitch: quantity('deg', 5) })
  assert.deepEqual(cli(['inspect', ...source]).value.pose, unwrap(plan.read(0)))
})

test('read either a pose or one composable quantity, rejecting absent and inherited names', () => {
  const query = ['query', ...source, '--at', '0.75s']
  assert.deepEqual(cli(query).value, { clearance: quantity('m', 0.16), pitch: quantity('deg', 30) })
  const one = processRun([...query, '--channel', 'pitch', '--pass-through'])
  assert.equal(one.status, 0, one.stderr)
  assert.deepEqual(JSON.parse(one.stdout), quantity('deg', 30))
  const rad = cli(['compose', 'measure', 'convert', '--to', 'rad', '--stdin'], 0, one.stdout).value
  assert.equal(cli(['query', 'measure', '--stdin'], 0, stringify(rad)).value.value, Math.PI / 6)
  for (const name of ['missing', 'toString', 'constructor']) {
    const fail = cli([...query, '--channel', name], 1)
    assert.equal(fail.error.code, 'channel.missing')
    assert.deepEqual(fail.error.path, ['arguments', 'channel'])
    assert.equal(fail.error.context.id, name)
  }
})

test('sample shared ticks, exact turns and later times in arbitrary order with the SDK', async () => {
  const registry = createRegistry()
  for (const t of [0.75, 0, 0.2500005, 1, 0.249999, 0.3, 0.125, 0.5, 86400]) {
    const cmd = parseArgv(['query', ...source, '--at', String(t)], registry, 'stride').command
    const answer = await execute(
      cmd,
      { project: '.', permissions: ['read', 'filesystem'], read: async () => stringify(stride) },
      registry,
    )
    assert.ok(answer.ok, JSON.stringify(answer))
    assert.deepEqual(answer.value, unwrap(plan.read(t)))
  }
})

test('duplicate names and bad keys keep the engine path and the source location', () => {
  const aliased = cli(['inspect', 'clip', '--stdin'], 1, stringify(clip(foot, foot)))
  assert.equal(aliased.error.code, 'input.syntax')
  const [first, last] = angle.track.keys
  for (const data of [
    clip(foot, structuredClone(foot)),
    {
      ...stride,
      channels: [foot, { ...angle, track: { ...angle.track, keys: [first, { ...last, at: 0 }] } }],
    },
    {
      ...stride,
      channels: [
        foot,
        { ...angle, track: { ...angle.track, keys: [first, { ...last, value: quantity('m', 30) }] } },
      ],
    },
  ]) {
    const expected = compileClipResult(data)
    if (expected.ok) assert.fail('core accepted malformed clip')
    const failed = cli(['inspect', 'clip', '--stdin'], 1, stringify(data))
    assert.deepEqual(failed.error, expected.error)
    assert.equal(failed.locations[0].file, '-')
    assert.ok(failed.locations[0].start.line > 10)
    assert.deepEqual(failed.locations[0].source, expected.error.path)
  }
})

test('source preview agrees with Studio, and diagnostics select the original inner key', () => {
  const raw = readFileSync(root + file, 'utf8')
  const view = cli(['validate', 'source', '-f', file]).value
  assert.deepEqual(view.clip, inspectClip(plan))
  for (const [format, input] of [
    ['yaml', raw],
    ['json', JSON.stringify(stride)],
  ] as const) {
    const report = reviewSource({ name: '-', text: input, format, through: 0.75 })
    if (!report.ok) assert.fail(JSON.stringify(report.error))
    const { ok: _, ...expected } = report
    const actual = cli(['preview', 'source', '--stdin', '--at', '750ms', '--read-only'], 0, input)
    assert.deepEqual(actual.value, expected)
    assert.deepEqual(actual.value.clip.pose, unwrap(plan.read(0.75)))
  }
  const damaged = '\uFEFF# 🦶 보행\r\n' + raw.replaceAll('\n', '\r\n').replace('at: 0.5', 'at: 0')
  const issue = cli(['diagnose', 'source', '--stdin', '--input-format', 'yaml'], 0, damaged).value
    .diagnostics[0]
  assert.deepEqual(issue.source, ['channels', 1, 'track', 'keys', 1, 'at'])
  assert.equal(damaged.slice(issue.start.offset, issue.end.offset), '0')
  assert.deepEqual(
    cli(['preview', 'source', '--stdin', '--input-format', 'yaml'], 1, damaged).locations[0],
    issue,
  )
})
