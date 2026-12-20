import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  compileInspector,
  fieldInspector,
  inspector,
  labels,
  readout,
  removeReadout,
  replaceReadout,
  surfaceInspector,
  valueAt,
} from '../../../src/engine/inspection/index.js'
import { unwrap } from '../src/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const ramp = 'packages/cli/examples/ramp.surface.json'
const air = 'packages/cli/examples/ridge.air.json'
const radius = readout(
  'radius',
  '접촉 반경',
  valueAt('radius', 'value'),
  ' ',
  labels(valueAt('radius', 'unit'), { m: '미터', cm: '센티미터' }),
)
const landing = inspector('Landing', surfaceInspector(), removeReadout('grid'), replaceReadout(radius))
function reference(...argv: string[]) {
  const result = processRun(argv, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return JSON.parse(result.stdout)
}
test('read exactly the same grid summaries and ordered display rows as the public inspector', async (t) => {
  const { dir } = await project(t)
  for (const [kind, file, tool] of [
    ['surface', ramp, landing],
    ['field', air, fieldInspector()],
  ] as const) {
    const path = join(dir, 'tool.yaml')
    const source = stringify(tool)
    await writeFile(path, source)
    const command = ['inspect', kind, '-f', file]
    const report = cli([...command, '--inspector', '-', '--read-only'], 0, source)
    assert.deepEqual({ ok: true, ...report.value }, reference(file, '--inspector=' + path))
    assert.deepEqual(
      report.value.inspection.values,
      unwrap(compileInspector(tool).read(report.value[kind])),
    )
    const schema = z.fromJSONSchema(
      cli(['get', 'schema', 'response', '--verb', 'inspect', '--resource', kind]).value,
    )
    assert.ok(schema.safeParse(report).success)
    assert.equal(report.value.inspection.values.length, 7)
    assert.equal(report.value[kind].values, undefined)
    if (kind === 'surface') {
      assert.deepEqual(report.value.inspection.values.at(-1), {
        id: 'radius',
        label: '접촉 반경',
        value: '0.1 미터',
      })
      assert.deepEqual(report.value.inspection.steps.at(-1).previous, ['parts', 0, 'parts', 1])
    }
    delete report.value.inspection.values
    assert.equal(schema.safeParse(report).success, false)
  }
})
test('inspecting one point returns the same summary plus the independent query result', () => {
  for (const [kind, file, at] of [
    ['surface', ramp, 'dock'],
    ['field', air, 'ridge'],
  ] as const) {
    const location = 'packages/cli/examples/' + at + '.point.json'
    const args = [kind, '-f', file, '--point', location]
    const info = cli(['inspect', ...args]).value
    assert.deepEqual({ ok: true, ...info }, reference(file, '--point=' + location))
    assert.deepEqual(info.value, cli(['query', ...args]).value)
    assert.equal(info.inspection, undefined)
    assert.equal(
      cli(['inspect', ...args, '--inspector', 'absent', '--emit-command'], 1).error.code,
      'input.conflict',
    )
  }
})
test('a missing selector belongs to the panel while invalid coordinates and grid declarations keep their own sources', async (t) => {
  const { dir, call } = await project(t)
  const inspectorFile = 'landing.yaml'
  await writeFile(join(dir, inspectorFile), stringify(landing))
  const tool = cli(['inspect', 'field', '-f', air, '--inspector', '-'], 1, stringify(landing))
  assert.equal(tool.error.code, 'inspector.missing')
  assert.deepEqual(tool.error.context.input, ['radius', 'value'])
  assert.equal(tool.locations[0].file, '-')
  assert.deepEqual(tool.locations[0].source, ['parts', 2, 'row', 'content', 0, 'path', 0])
  assert.equal(tool.value, undefined)
  const invalid = call(['inspect', 'surface', '--stdin', '--inspector', inspectorFile], 1, '{')
  assert.equal(invalid.locations[0].file, '-')
  for (const key of ['point', 'inspector']) {
    assert.equal(cli(['inspect', 'surface', '--stdin', '--' + key, '-'], 1).error.code, 'input.conflict')
    const invalid = cli(['inspect', 'surface', '-f', ramp, '--' + key, '-'], 1, '{')
    assert.equal(invalid.locations[0].file, '-')
  }
  const outside = cli(
    ['inspect', 'surface', '-f', ramp, '--point', '-'],
    1,
    stringify({ space: { id: 'Dock', unit: 'm' }, x: 5, z: 1 }),
  )
  assert.equal(outside.error.code, 'field.outside')
  assert.equal(outside.locations[0].file, '-')
  assert.deepEqual(outside.locations[0].source, ['x'])
})
