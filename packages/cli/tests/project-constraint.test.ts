import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  alignToNormal,
  compileRig,
  drive,
  footIK,
  projectOn,
  projectionSchema,
  reach,
  twoBone,
} from '../../../src/engine/animation/index.js'
import { convert, quantity } from '../../../src/engine/units/index.js'
import { unwrap } from '../src/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const free = 'packages/cli/examples/free-step.rig.yaml'
const file = 'packages/cli/examples/ramp.surface.json'
const ramp = JSON.parse(readFileSync(root + file, 'utf8'))
const leg = parse(readFileSync(root + free, 'utf8'))
const aim = reach(twoBone('Hip', 'Knee', 'Ankle', 'z'), 'Guide')
const lift = drive('lift', 'm')
const foot = footIK(aim, ramp, lift)
const surface = ['--surface', file]
const projectGoal = ['compose', 'constraint', '--stdin', ...surface, '--drive', 'lift']
const bind = ['compose', 'rig', '-f', free, '--with', '-']
const height = convert(quantity('cm', 9), 'm')
test('declare ground projection and sole alignment separately or together, and extract reusable parts', () => {
  assert.deepEqual(
    cli(['get', 'schema', 'projection']).value,
    z.toJSONSchema(projectionSchema, { io: 'input' }),
  )
  const projected = cli(projectGoal, 0, stringify(aim)).value
  assert.deepEqual(projected, projectOn(aim, ramp, lift))
  const aligned = cli(
    ['compose', 'reach', '--stdin', '--align-to-normal', 'y'],
    0,
    stringify(projected),
  ).value
  assert.deepEqual(aligned, alignToNormal(projected, 'y'))
  assert.deepEqual(aligned, foot)
  const together = processRun(
    [...projectGoal, '--align-to-normal', 'y', '--pass-through'],
    JSON.stringify(aim),
  )
  assert.equal(together.status, 0, together.stderr)
  assert.equal(together.stderr, '')
  assert.deepEqual(JSON.parse(together.stdout), foot)
  const walker = cli(bind, 0, together.stdout).value
  assert.deepEqual(walker, { ...leg, constraints: [foot] })
  for (const [emit, expected] of [
    ['reach', aim],
    ['surface', ramp],
    ['clearance', lift],
    ['chain', aim.chain],
    ['constraint', foot],
  ] as const) {
    assert.deepEqual(
      cli(['export', 'constraint', '0', '--stdin', '--emit', emit], 0, JSON.stringify(walker)).value,
      expected,
    )
  }
  const vector = cli([...projectGoal, '--vector', '[0,2,0]'], 0, JSON.stringify(aim)).value
  assert.deepEqual(vector, footIK(aim, ramp, lift, [0, 2, 0]))
  assert.deepEqual(
    unwrap(compileRig(cli(bind, 0, stringify(vector)).value).trace(0.5)),
    unwrap(compileRig(walker).trace(0.5)),
  )
})
test('at both contacts and at mid-step the projected chain agrees with the compiler and original headless inspector', async (t) => {
  const { call, dir } = await project(t)
  const composed = cli([...projectGoal, '--align-to-normal', 'y'], 0, stringify(aim)).value
  const linked = cli(bind, 0, JSON.stringify(composed)).value
  const path = join(dir, 'walk.yaml')
  await writeFile(path, stringify(linked))
  const plan = compileRig({ ...leg, constraints: [foot] })
  for (const [at, seconds] of [
    ['0s', 0],
    ['500ms', 0.5],
    ['1s', 1],
  ] as const) {
    const result = call(['inspect', 'rig', '-f', 'walk.yaml', '--at', at, '--trace']).value
    assert.equal(result.constraints.results[0].status, 'reached')
    const expected = unwrap(plan.trace(seconds))
    assert.deepEqual(result.contacts, expected.contacts)
    assert.deepEqual(result.pose, expected.pose)
    const [contact] = result.contacts
    const sole = result.pose.joints.Sole.position
    const gap = Math.hypot(...contact.position.map((x: number, i: number) => x - sole[i]))
    assert.ok(Math.abs(gap - (seconds === 0.5 ? 0.162 : 0)) < 1e-12)
    const inspected = processRun([path, '--at=' + at, '--trace'], '', [
      '--import',
      'tsx',
      'scripts/inspect-game.ts',
    ])
    assert.equal(inspected.status, 0, inspected.stderr)
    assert.deepEqual({ ok: true, ...result }, JSON.parse(inspected.stdout))
  }
})
test('preserve a measured clearance and its units while recomposing a contact with a different surface', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'goal.yaml'), stringify(foot))
  await writeFile(join(dir, 'ramp.json'), JSON.stringify(ramp))
  const cmd = ['compose', 'constraint', '-f', 'goal.yaml', '--surface', 'ramp.json', '--clearance', '-']
  const body = call(cmd, 0, stringify(height)).value
  assert.deepEqual(body, footIK(aim, ramp, height))
  assert.deepEqual(call(cmd, 0, stringify(lift)).value, foot)
  assert.deepEqual(
    call([...cmd, '--vector', '[1,0,0]'], 0, stringify(height)).value,
    footIK(aim, ramp, height, [1, 0, 0]),
  )
  const bad = call(cmd, 1, stringify(quantity('s', 0.1)))
  assert.equal(bad.error.code, 'unit.mismatch')
  assert.equal(bad.locations[0].file, '-')
  assert.deepEqual(bad.locations[0].source, ['unit'])
  const invalid = call(
    ['compose', 'constraint', '-f', 'goal.yaml', '--surface', '-', '--drive', 'lift'],
    1,
    stringify({ ...ramp, radius: quantity('m', 0) }),
  )
  assert.equal(invalid.error.code, 'field.radius')
  assert.equal(invalid.locations[0].file, '-')
  assert.deepEqual(invalid.locations[0].source, ['radius', 'value'])
})
test('reject contradictory partial operations early and leave physical linkage to the actual rig compiler', () => {
  for (const flags of [
    ['--drive', 'lift'],
    surface,
    [...surface, '--drive', 'lift', '--clearance', 'x.json'],
    ['--vector', '[0,1,0]', '--align-to-normal', 'x'],
    [],
  ]) {
    assert.equal(cli(['compose', 'constraint', '-f', 'absent', ...flags, '--emit-command'], 1).ok, false)
  }
  assert.equal(
    cli(['compose', 'constraint', '--stdin', '--surface', '-', '--drive', 'lift'], 1).error.code,
    'input.conflict',
  )
  assert.equal(
    cli(['compose', 'constraint', '--stdin', '--align-to-normal', 'y'], 1, stringify(aim)).error.code,
    'constraint.projection',
  )
  assert.equal(
    cli(
      ['export', 'constraint', '0', '-f', 'packages/cli/examples/grab.rig.yaml', '--emit', 'surface'],
      1,
    ).error.code,
    'constraint.projection',
  )
  for (const [flags, code, source] of [
    [['--drive', 'ghost'], 'animation.missingInput', ['projection', 'clearance', 'id']],
    [['--drive', 'lift', '--vector', '[0,0,0]'], 'animation.axis', ['projection', 'alignment', 'axis']],
  ] as const) {
    const row = cli(['compose', 'constraint', '--stdin', ...surface, ...flags], 0, stringify(aim)).value
    const failed = cli(bind, 1, stringify(row))
    assert.equal(failed.error.code, code)
    assert.deepEqual(failed.locations[0].source, source)
    assert.equal(failed.locations[0].file, '-')
  }
  const negative = cli(bind, 1, stringify(projectOn(aim, ramp, quantity('m', -0.1))))
  assert.equal(negative.error.code, 'animation.clearance')
  assert.deepEqual(negative.locations[0].source, ['projection', 'clearance', 'value'])
})
