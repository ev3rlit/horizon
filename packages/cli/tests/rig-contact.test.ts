import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compileRig, footIK, reach, twoBone } from '../../../src/engine/animation/index.js'
import { space, axis, lattice, scalarField, surface } from '../../../src/engine/field/index.js'
import { convert, quantity } from '../../../src/engine/units/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
const base = parse(readFileSync(root + 'packages/cli/examples/grab.rig.yaml', 'utf8'))
delete base.constraints
const grid = lattice(space('Deck', 'm'), axis(0, 4, 2), axis(-1, 1, 2))
const ramp = surface(scalarField(grid, 'm', [0, 1, 0, 1]), convert(quantity('cm', 10), 'm'))
const aim = reach(twoBone('Shoulder', 'Elbow', 'Wrist', 'y'), 'Handle', 'clamp')
const projected = footIK(aim, ramp, quantity('m', 0.15))
const file = 'projected.yaml'
const input = stringify({ ...base, constraints: [projected] })
test('contacts from a projected reach match the source inspector and do not change the ordinary pose', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, file), input)
  const compiled = compileRig(parse(input))
  const args = ['inspect', 'rig', '-f', file, '--at', '250ms']
  const result = call([...args, '--trace']).value
  const trace = compiled.trace(0.25)
  if (!trace.ok) assert.fail(JSON.stringify(trace.error))
  assert.ok(trace.value.contacts)
  assert.deepEqual(result.contacts, trace.value.contacts)
  assert.deepEqual(result.contacts[0].position, [1, 0.25, 0])
  assert.equal(result.contacts[0].clearance, 0.15)
  assert.ok(result.contacts[0].normal[0] < 0)
  const plain = call(args).value
  assert.equal(plain.contacts, undefined)
  assert.deepEqual(plain.pose, result.pose)
  const report = processRun([join(dir, file), '--at=250ms', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(report.status, 0, report.stderr + report.stdout)
  assert.deepEqual({ ok: true, ...result }, JSON.parse(report.stdout))
})
test('compose open constraint data only through unit-checked linking and locate an invalid measurement in the added source', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'empty.yaml'), stringify(base))
  const cmd = ['compose', 'rig', '-f', 'empty.yaml', '--with', '-']
  const linked = call(cmd, 0, stringify(projected)).value
  assert.deepEqual(linked.constraints, [projected])
  const invalid = JSON.parse(JSON.stringify(projected))
  invalid.projection.clearance = { kind: 'quantity', unit: 's', value: 1 }
  const r = call(cmd, 1, stringify(invalid))
  assert.equal(r.error.code, 'unit.mismatch')
  assert.deepEqual(r.locations[0].source, ['projection', 'clearance', 'unit'])
  assert.equal(r.locations[0].file, '-')
  const missing = cli(
    ['inspect', 'rig', '--stdin', '--trace', '--at', '750ms'],
    0,
    stringify(base),
  ).value
  assert.ok(!('contacts' in missing))
})
