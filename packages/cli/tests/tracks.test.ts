import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileTrack,
  compileTrackResult,
  inspectTrack,
  keyframe,
  loop,
  once,
  pingPong,
  sampleTrack,
  smoothStep,
  track,
} from '../../../src/engine/animation/index.js'
import { add, gameTime, seconds } from '../../../src/engine/composition/index.js'
import { convert, quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, root, expedition, processRun } from './process.js'

const lift = pingPong(
  track(
    'm',
    keyframe(seconds(0), quantity('m', 0), smoothStep()),
    keyframe(seconds(1), convert(quantity('cm', 400), 'm')),
  ),
)
const file = 'packages/cli/examples/lift.track.yaml'
const from = ['track', '-f', file]
const json = (v: unknown) => JSON.stringify(v)
const sample = ['query', ...from, '--at']
function inspector(...args: string[]) {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return JSON.parse(result.stdout)
}
test('inspect and compile a returning lift, matching the published inspector, its IR and its schema', () => {
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), lift)
  const checked = cli(['validate', ...from]).value
  assert.deepEqual(checked, { valid: true, kind: 'track', ...inspectTrack(compileTrack(lift)) })
  const output = processRun(['validate', 'track', '--stdin', '--pass-through'], stringify(lift))
  assert.equal(output.status, 0, output.stderr + output.stdout)
  assert.deepEqual(JSON.parse(output.stdout), lift)
  assert.deepEqual(
    cli(['compile', 'tracks', '--stdin'], 0, output.stdout).value,
    inspector(file, '--ir'),
  )
  assert.deepEqual(cli(['get', 'schema', 'track']).value, inspector('--schema=track'))
  for (const at of ['250ms', '1.75s', '2s']) {
    const info = cli(['inspect', ...from, '--at', at]).value
    assert.deepEqual({ ok: true, ...info }, inspector(file, '--at=' + at))
    assert.deepEqual(info.value, quantity('m', at === '2s' ? 0 : 0.625))
  }
  assert.deepEqual(cli([...sample, '250ms', '--read-only']).value, quantity('m', 0.625))
  assert.equal(cli([...sample, '1y'], 1).error.code, 'time.invalid')
})
test('once, loop and pingPong have distinct endpoints and are independent of the sample order', async () => {
  const registry = createRegistry()
  for (const data of [once(lift), loop(lift), pingPong(lift)]) {
    const plan = compileTrack(data)
    for (const time of [2, 0, 1, 1.000001, 0.999999, 1.25, 0.0000005, 1, 86400]) {
      const command = parseArgv([...sample, String(time)], registry, 'frame').command
      const answer = await execute(
        command,
        { project: '.', permissions: ['read', 'filesystem'], read: async () => json(data) },
        registry,
      )
      assert.ok(answer.ok, json(answer))
      assert.deepEqual(answer.value, unwrap(plan.read(time)))
    }
  }
})
test('bind track sampling to the simulation clock or another expression and evaluate the resulting formula', () => {
  const clock = cli(['connect', ...from]).value
  assert.deepEqual(clock, sampleTrack(lift, gameTime()))
  const relative = add(gameTime(), -1)
  const result = processRun(['connect', ...from, '--expression', '-', '--pass-through'], json(relative))
  assert.equal(result.status, 0, result.stderr + result.stdout)
  assert.deepEqual(JSON.parse(result.stdout), sampleTrack(lift, relative))
  const query = ['query', 'formula', 'Scout', '-f', expedition, '--expression', '-', '--at']
  const value = cli([...query, '1.25s'], 0, result.stdout).value
  assert.equal(value.value, 0.625)
  assert.deepEqual(value.reads, ['$time'])
  assert.equal(cli([...query, '0.5s'], 0, result.stdout).value.value, 0)
  const bad = cli(['connect', ...from, '--expression', '-'], 1, '{"kind":"missing"}')
  assert.equal(bad.locations[0].file, '-')
  assert.equal(cli(['connect', 'track', '--stdin', '--expression', '-'], 1).error.code, 'input.conflict')
})
test('time order, precision and measure unit failures retain source paths through validation and inspection', () => {
  const [first, last] = lift.keys
  for (const [keys, code] of [
    [[{ ...first, at: 0.1 }, last], 'animation.origin'],
    [[first, { ...last, at: 0 }], 'animation.order'],
    [[first, { ...last, at: 0.0000001 }], 'animation.precision'],
    [[first, { ...last, value: quantity('s', 1) }], 'unit.mismatch'],
  ] as const) {
    const invalid = { ...lift, keys }
    const ref = compileTrackResult(invalid)
    if (ref.ok) assert.fail('invalid track accepted by the core')
    const fail = cli(['inspect', 'track', '--stdin'], 1, stringify(invalid))
    assert.equal(fail.error.code, code, json(fail))
    assert.deepEqual(fail.error.path, ref.error.path)
    assert.deepEqual(fail.locations[0].source, ref.error.path)
    assert.equal(fail.locations[0].file, '-')
    assert.ok(!('value' in fail))
  }
})
