import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  axis,
  compileSurface,
  inspectSurface,
  lattice,
  point,
  scalarField,
  space,
  surface,
  surfaceSummarySchema,
} from '../../../src/engine/field/index.js'
import { convert, quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const dock = space('Dock', 'm')
const grid = lattice(dock, axis(0, 4, 2), axis(0, 2, 2))
const deck = scalarField(grid, 'm', [0, 1, 0, 1])
const ramp = surface(deck, convert(quantity('cm', 10), 'm'))
const file = 'packages/cli/examples/ramp.surface.json'
const station = 'packages/cli/examples/dock.point.json'
const args = ['surface', '-f', file]
const at = ['query', ...args, '--point', station]
const many = ['query', ...args, '--columns', '-']
const plan = compileSurface(ramp)
const registry = createRegistry()
function inspector(...args: string[]) {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return JSON.parse(result.stdout)
}

test('the ramp declaration, physical radius and exact contact agree with the public headless inspector', () => {
  assert.deepEqual(JSON.parse(readFileSync(root + file, 'utf8')), ramp)
  assert.deepEqual(JSON.parse(readFileSync(root + station, 'utf8')), point(dock, 2, 1))
  assert.deepEqual(cli(['get', 'schema', 'surface']).value, inspector('--schema=surface'))
  assert.deepEqual(
    cli(['get', 'schema', 'surface-summary']).value,
    z.toJSONSchema(surfaceSummarySchema, { io: 'input' }),
  )
  const summary = cli(['inspect', ...args]).value
  assert.deepEqual({ ok: true, ...summary }, inspector(file))
  assert.deepEqual(summary, { kind: 'surface', surface: inspectSurface(plan) })
  assert.deepEqual(summary.surface.radius, quantity('m', 0.1))
  assert.equal('values' in summary.surface, false)
  assert.deepEqual(cli(['validate', ...args]).value, {
    valid: true,
    kind: 'surface',
    unit: 'm',
    samples: 4,
    radius: quantity('m', 0.1),
  })
  const raw = processRun(['validate', 'surface', '--stdin', '--pass-through'], stringify(ramp))
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), ramp)
  assert.deepEqual(cli(['compile', 'surfaces', '--stdin'], 0, raw.stdout).value, inspector(file, '--ir'))
  const hit = cli([...at, '--read-only']).value
  assert.deepEqual(hit, inspector(file, '--point=' + station).value)
  assert.deepEqual(hit.position, [2, 0.5, 1])
  assert.ok(Math.abs(hit.normal[0] / hit.normal[1] + 0.25) < 1e-12)
  assert.equal(hit.normal[2], 0)
  assert.deepEqual(cli(['export', ...args, '--emit', 'field']).value, deck)
  assert.deepEqual(cli(['export', ...args, '--emit', 'radius']).value, ramp.radius)
})
test('surface columns preserve order and repeated samples including clipped edges, and expose only JSON arrays', async () => {
  const coords = { space: dock, x: [0, 2, 4, 2], z: [1, 1, 2, 1] }
  const result = cli(many, 0, stringify(coords)).value
  assert.deepEqual(result.heights, [0, 0.5, 1, 0.5])
  assert.deepEqual(result.normals.slice(3, 6), cli(at).value.normal)
  const schema = z.fromJSONSchema(cli(['get', 'schema', 'surface-readings']).value)
  assert.ok(schema.safeParse(result).success)
  for (const filter of ['linear', 'nearest', 'monotone'] as const) {
    const data = surface(
      scalarField(grid, 'm', [0, 1, 0, 1], { filter, edge: 'clamp' }),
      quantity('m', 0.1),
    )
    const path = { space: dock, x: [...coords.x, 7, -1, 1.09], z: [...coords.z, 1, 3, 2.1] }
    const current = compileSurface(data)
    const readings = unwrap(current.readMany(dock, Float64Array.from(path.x), Float64Array.from(path.z)))
    const expected = { space: dock, heights: [...readings.heights], normals: [...readings.normals] }
    const reads: string[] = []
    const command = parseArgv(
      ['query', 'surface', '-f', 'deck.json', '--columns', 'dock.json'],
      registry,
      'dock',
    ).command
    const answer = await execute(
      command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (name) => {
          reads.push(name)
          return JSON.stringify(name === 'deck.json' ? data : path)
        },
      },
      registry,
    )
    assert.ok(answer.ok, JSON.stringify(answer))
    assert.deepEqual(reads, ['deck.json', 'dock.json'])
    assert.deepEqual(answer.value, expected)
    assert.deepEqual(expected.normals.slice(12, 15), [0, 1, 0])
    for (const [i, x] of path.x.entries()) {
      const hit = unwrap(current.read(point(dock, x, path.z[i])))
      assert.equal(expected.heights[i], hit.position[1])
      assert.deepEqual(expected.normals.slice(i * 3, i * 3 + 3), hit.normal)
    }
  }
})
test('surface input and resolution failures retain the operand, axis and first failing row with no partial result', () => {
  const data = { space: dock, x: [0, 5, 2], z: [0, 1, 1] }
  for (const [coords, code, path] of [
    [data, 'field.outside', ['x', 1]],
    [{ ...data, z: [] }, 'field.length', ['z']],
    [{ ...data, space: { ...dock, id: 'Deck' } }, 'field.space', ['space', 'id']],
  ] as const) {
    const failure = cli(many, 1, stringify(coords))
    assert.equal(failure.error.code, code)
    assert.deepEqual(failure.error.path, path)
    assert.deepEqual(failure.locations[0].source, path)
    assert.equal(failure.locations[0].file, '-')
    assert.equal(failure.value, undefined)
  }
  const tiny = surface(deck, quantity('m', Number.MIN_VALUE))
  const resolution = cli(['query', 'surface', '--stdin', '--point', station], 1, JSON.stringify(tiny))
  assert.equal(resolution.error.code, 'field.resolution')
  assert.equal(resolution.locations[0].file, station)
  assert.deepEqual(resolution.locations[0].source, ['x'])
  assert.equal(cli(['query', 'surface', '--stdin', '--point', '-'], 1).error.code, 'input.conflict')
  assert.equal(cli([...many, '--point', station], 1).error.code, 'input.conflict')
  assert.equal(cli(['query', ...args], 1).error.code, 'input.required')
  assert.equal(cli(many, 1, '{').locations[0].file, '-')
})
test('a full batch fits in a reusable pass-through document and the next row is rejected', () => {
  const points = Array(32_768).fill(1)
  const command = processRun(
    [...many, '--pass-through'],
    JSON.stringify({ space: dock, x: points, z: points }),
  )
  assert.equal(command.status, 0, command.stderr)
  assert.equal(command.stderr, '')
  assert.ok(Buffer.byteLength(command.stdout) <= 4 * 1024 * 1024)
  const batch = JSON.parse(command.stdout)
  assert.equal(batch.heights.length, 32_768)
  assert.equal(batch.heights.at(-1), 0.25)
  assert.equal(batch.normals.length, 3 * 32_768)
  const large = Array(32_769).fill(1)
  assert.equal(
    cli(many, 1, JSON.stringify({ space: dock, x: large, z: large })).error.code,
    'schema.invalid',
  )
})
test('radius and field unit errors point to the original surface declaration', () => {
  for (const [doc, code, path] of [
    [{ ...ramp, radius: quantity('m', 0) }, 'field.radius', ['radius', 'value']],
    [{ ...ramp, radius: quantity('s', 1) }, 'unit.mismatch', ['radius', 'unit']],
    [{ ...ramp, field: { ...deck, unit: 'cm' } }, 'unit.mismatch', ['field', 'unit']],
  ] as const) {
    const failure = cli(['validate', 'surface', '--stdin'], 1, stringify(doc))
    assert.equal(failure.error.code, code)
    assert.deepEqual(failure.locations[0].source, path)
  }
})
