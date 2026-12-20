import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  axis,
  compileSurface,
  lattice,
  point,
  scalarField,
  space,
  surface,
} from '../../../src/engine/field/index.js'
import { convert, quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const dock = space('Dock', 'm')
const grid = lattice(dock, axis(0, 4, 2), axis(0, 2, 2))
const deck = scalarField(grid, 'm', [0, 1, 0, 1])
const radius = convert(quantity('cm', 10), 'm')
const ramp = surface(deck, radius)
const base = 'packages/cli/examples/ramp.surface.json'
const exportPart = (part: string) => cli(['export', 'surface', '-f', base, '--emit', part]).value
test('split a surface into declarations, feed either operand from the pipe and preserve the original measurement', async (t) => {
  const { call, dir, flags } = await project(t)
  const field = exportPart('field'),
    measure = exportPart('radius')
  await writeFile(join(dir, 'deck.yaml'), stringify(field))
  await writeFile(join(dir, 'radius.json'), JSON.stringify(measure))
  const raw = processRun(
    ['create', 'surface', ...flags, '-f', 'deck.yaml', '--radius', '-', '--read-only', '--pass-through'],
    stringify(measure),
  )
  assert.equal(raw.status, 0, raw.stderr)
  assert.equal(raw.stderr, '')
  assert.deepEqual(JSON.parse(raw.stdout), ramp)
  assert.deepEqual(
    call(['create', 'surface', '--stdin', '--radius', 'radius.json'], 0, stringify(field)).value,
    ramp,
  )
  const hit = cli(
    ['query', 'surface', '--stdin', '--point', 'packages/cli/examples/dock.point.json'],
    0,
    raw.stdout,
  )
  assert.deepEqual(hit.value, unwrap(compileSurface(ramp).read(point(dock, 2, 1))))
})
test('replacing one or both parts permits a unit change only when the new surface is coherent', async (t) => {
  const { call, dir } = await project(t)
  const source = stringify(ramp)
  await writeFile(join(dir, 'input.yaml'), source)
  const compose = ['compose', 'surface', '-f', 'input.yaml']
  const small = quantity('m', 0.01)
  assert.deepEqual(call([...compose, '--radius', '-'], 0, stringify(small)).value, surface(deck, small))
  const low = scalarField(grid, 'm', [0, 0.5, 0, 0.5])
  assert.deepEqual(call([...compose, '--field', '-'], 0, stringify(low)).value, surface(low, radius))
  const centimeters = scalarField(
    lattice(space('Dock', 'cm'), axis(0, 400, 2), axis(0, 200, 2)),
    'cm',
    [0, 100, 0, 100],
  )
  const mismatch = call([...compose, '--field', '-'], 1, stringify(centimeters))
  assert.equal(mismatch.error.code, 'unit.mismatch')
  assert.equal(mismatch.locations[0].file, 'input.yaml')
  assert.deepEqual(mismatch.locations[0].source, ['radius'])
  await writeFile(join(dir, 'grid.yaml'), stringify(centimeters))
  const resized = call(
    [...compose, '--field', 'grid.yaml', '--radius', '-'],
    0,
    stringify(quantity('cm', 10)),
  )
  assert.deepEqual(resized.value, surface(centimeters, quantity('cm', 10)))
  assert.equal(await readFile(join(dir, 'input.yaml'), 'utf8'), source)
})
test('report the exact contributing file in a failed surface and refuse missing or overlapping inputs before execution', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'deck.json'), JSON.stringify(deck))
  await writeFile(join(dir, 'radius.json'), JSON.stringify(radius))
  const bad = { ...deck, unit: 'cm' }
  const create = ['create', 'surface', '-f', 'deck.json', '--radius', '-']
  for (const [input, code, key] of [
    [quantity('s', 1), 'unit.mismatch', 'unit'],
    [quantity('m', 0), 'field.radius', 'value'],
  ] as const) {
    const response = call(create, 1, stringify(input))
    assert.equal(response.error.code, code)
    assert.deepEqual(response.error.path, ['radius', key])
    assert.equal(response.locations[0].file, '-')
    assert.deepEqual(response.locations[0].source, [key])
  }
  const wrong = call(['create', 'surface', '--stdin', '--radius', 'radius.json'], 1, stringify(bad))
  assert.equal(wrong.error.code, 'unit.mismatch')
  assert.deepEqual(wrong.error.path, ['field', 'unit'])
  assert.deepEqual(wrong.locations[0].source, ['unit'])
  const replacement = cli(['compose', 'surface', '-f', base, '--field', '-'], 1, stringify(bad))
  assert.deepEqual(replacement.locations[0].source, ['unit'])
  assert.equal(replacement.locations[0].file, '-')
  assert.equal(call(create, 1, '{').locations[0].file, '-')
  assert.equal(cli(['compose', 'surface', '-f', base, '--emit-command'], 1).error.code, 'input.required')
  for (const args of [
    ['create', 'surface', '--stdin', '--radius', '-'],
    ['compose', 'surface', '-f', base, '--radius', '-', '--field', '-'],
  ]) {
    assert.equal(cli(args, 1).error.code, 'input.conflict')
  }
})
test('a failed base never opens the replacement and the same operand cannot change between reads in one request', async () => {
  const registry = createRegistry()
  const args = [
    'compose',
    'surface',
    '-f',
    'surface.json',
    '--field',
    'data.json',
    '--radius',
    'data.json',
  ]
  const command = parseArgv(args, registry, 'check').command
  for (const valid of [false, true]) {
    const reads: string[] = []
    const response = await execute(
      command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (name) => {
          reads.push(name)
          return name === 'surface.json'
            ? JSON.stringify(valid ? ramp : { ...ramp, radius: quantity('m', 0) })
            : JSON.stringify(reads.length === 2 ? deck : radius)
        },
      },
      registry,
    )
    assert.ok(!response.ok)
    assert.equal(response.error.code, valid ? 'schema.invalid' : 'field.radius')
    assert.deepEqual(reads, valid ? ['surface.json', 'data.json'] : ['surface.json'])
  }
})
