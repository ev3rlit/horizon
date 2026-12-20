import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { axis, lattice, point, scalarField, space } from '../../../src/engine/field/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { root, cli, processRun } from './process.js'

const air = 'packages/cli/examples/ridge.air.json'
const station = 'packages/cli/examples/ridge.point.json'
const ridge = space('Ridge', 'm')
const grid = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const decl = JSON.parse(readFileSync(root + air, 'utf8'))
const json = (d: unknown) => JSON.stringify(d)
const temperatures = { unit: 'degC', values: [-10, -5, 0, -2, 3, 8] }
const altitudes = { unit: 'm', values: [100, 120, 140, 140, 160, 180] }
const makePoint = ['create', 'point', 'Ridge', '--unit', 'm', '--x', '5', '--z', '2']
const makeGrid = ['create', 'lattice', 'Ridge', '--unit', 'm', '--x', json(grid.x), '--z', json(grid.z)]
const from = ['create', 'field', '--lattice', 'grid.yaml', '--stdin']
const read = ['export', 'field', '-f', air, '--emit']
test('build locations and one source lattice from typed options without file access', async () => {
  const host = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail('unexpected read'),
  }
  const registry = createRegistry()
  for (const [cmd, data] of [
    [makePoint, point(ridge, 5, 2)],
    [makeGrid, grid],
  ] as const) {
    const { command } = parseArgv(cmd, registry, 'survey')
    const response = await execute(command, host, registry)
    assert.ok(response.ok, json(response))
    assert.deepEqual(response.value, data)
    const raw = processRun([...cmd, '--pass-through'])
    assert.equal(raw.status, 0, raw.stderr + raw.stdout)
    assert.deepEqual(JSON.parse(raw.stdout), data)
  }
  assert.deepEqual(cli(makePoint).value, JSON.parse(readFileSync(root + station, 'utf8')))
  assert.deepEqual(cli([...read, 'lattice']).value, grid)
  assert.deepEqual(cli([...read, 'readings']).value, temperatures)
  assert.equal(cli([...makePoint.slice(0, -1), 'Infinity'], 1).error.code, 'option.number')
  assert.equal(
    cli([...makeGrid.slice(0, -1), json({ ...grid.z, count: 1 })], 1).error.code,
    'schema.invalid',
  )
  assert.equal(
    cli(['create', 'point', 'Ridge', '--unit', 's', '--x', '0', '--z', '0'], 1).error.code,
    'schema.invalid',
  )
})
test('attach several sensor readings to one lattice, preserve engine defaults and retain the original value order', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, 'grid.yaml'), stringify(grid))
  assert.deepEqual(call(from, 0, stringify(temperatures)).value, decl)
  const ground = call([...from, '--edge', 'clamp', '--filter', 'nearest'], 0, json(altitudes)).value
  const expected = scalarField(grid, 'm', altitudes.values, { edge: 'clamp', filter: 'nearest' })
  assert.deepEqual(ground, expected)
  const raw = processRun([...from, ...flags, '--pass-through'], json(altitudes))
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(cli(['query', 'field', '--stdin', '--point', station], 0, raw.stdout).value, {
    kind: 'quantity',
    unit: 'm',
    value: 150,
  })
  const sampled = cli(
    ['query', 'field', '-f', air, '--columns', '-'],
    0,
    json({ space: ridge, x: [-10, 0, 10, -10, 0, 10], z: [0, 0, 0, 4, 4, 4] }),
  ).value
  assert.deepEqual(call(from, 0, json(sampled)).value, decl)
  await writeFile(join(dir, 'temps.json'), json(temperatures))
  assert.deepEqual(
    call(['create', 'field', '-f', 'temps.json', '--lattice', '-'], 0, json(grid)).value,
    decl,
  )
  assert.equal(call(['create', 'field', '--lattice', '-', '--stdin'], 1).error.code, 'input.conflict')
})
test('a cropped grid exports the source lattice, while inspection describes only its active window', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'grid.yaml'), json(grid))
  const region = { column: 1, row: 0, columns: 2, rows: 2 }
  const samples = {
    unit: 'm',
    values: [100, 120, 140, 140, 100, 120, 140, 140, 140, 160, 180, 180, 140, 160, 180, 180],
  }
  const args = [...from, '--filter', 'monotone', '--window', json(region), '--padding', '1']
  const patch = call(args, 0, json(samples)).value
  assert.deepEqual(
    patch,
    scalarField(grid, 'm', samples.values, { filter: 'monotone', window: region, padding: 1 }),
  )
  const projection = (name: string) =>
    call(['export', 'field', '--stdin', '--emit', name], 0, json(patch)).value
  assert.deepEqual(projection('lattice'), grid)
  assert.deepEqual(projection('readings'), samples)
  const summary = call(['inspect', 'field', '--stdin'], 0, json(patch)).value.field
  assert.deepEqual(summary.lattice.x, { min: 0, max: 10, count: 2 })
  assert.deepEqual(summary.bounds, { unit: 'm', min: 120, max: 180 })
  const bad = call([...from, '--window', json({ ...region, column: 2 })], 1, json(samples))
  assert.equal(bad.error.code, 'field.window')
  assert.deepEqual(bad.error.path, ['window', 'columns'])
  assert.equal(bad.locations, undefined)
})
test('field creation reports each faulty axis or reading in the supplying operand and refuses out-of-range data', async (t) => {
  const { call, dir } = await project(t)
  const file = join(dir, 'grid.yaml')
  await writeFile(file, stringify(grid))
  const invalid = call(from, 1, stringify({ ...temperatures, values: [-10, -5, -300, -2, 3, 8] }))
  assert.equal(invalid.error.code, 'unit.absoluteZero')
  assert.deepEqual(invalid.locations[0].source, ['values', 2])
  assert.equal(invalid.locations[0].file, '-')
  const shape = call(from, 1, json({ unit: 'm', values: [0, 1, 2, 3] }))
  assert.equal(shape.error.code, 'field.shape')
  assert.deepEqual(shape.locations[0].source, ['values'])
  const wrong = { ...grid, x: { ...grid.x, max: grid.x.min } }
  await writeFile(file, stringify(wrong))
  const bad = call(from, 1, json(temperatures))
  assert.equal(bad.error.code, 'field.axis')
  assert.deepEqual(bad.error.path, ['lattice', 'x', 'max'])
  assert.deepEqual(bad.locations[0].source, ['x', 'max'])
  assert.equal(bad.locations[0].file, 'grid.yaml')
  assert.equal(readFileSync(file, 'utf8'), stringify(wrong))
})
