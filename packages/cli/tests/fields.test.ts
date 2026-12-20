import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  compileField,
  inspectField,
  point,
  sample,
  space,
  sampleSchema,
  spaceSchema,
  pointSchema,
} from '../../../src/engine/field/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const air = 'packages/cli/examples/ridge.air.json'
const station = 'packages/cli/examples/ridge.point.json'
const read = (path: string) => JSON.parse(readFileSync(root + path, 'utf8'))
const ridge = read(air)
const here = point(space('Ridge', 'm'), 5, 2)
const check = ['validate', 'field', '--stdin']
const query = ['query', 'field', '-f', air, '--point', station]
const json = (value: unknown) => JSON.stringify(value, null, 2)
function inspector(...args: string[]) {
  const report = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(report.status, 0, report.stderr + report.stdout)
  return JSON.parse(report.stdout)
}

test('the spatial field schema, compiled declaration and compact description match the real engine inspector', () => {
  const info = cli(['inspect', 'field', '-f', air]).value
  assert.deepEqual({ ok: true, ...info }, inspector(air))
  assert.deepEqual(info, { kind: 'scalarField', field: inspectField(compileField(ridge)) })
  assert.ok(!('values' in info.field))
  const emitted = processRun([...check, '--pass-through'], stringify(ridge))
  assert.equal(emitted.status, 0, emitted.stdout + emitted.stderr)
  assert.deepEqual(JSON.parse(emitted.stdout), ridge)
  assert.deepEqual(cli(check, 0, emitted.stdout).value, {
    valid: true,
    kind: 'scalarField',
    unit: 'degC',
    samples: 6,
  })
  assert.deepEqual(
    cli(['compile', 'fields', '--stdin'], 0, emitted.stdout).value,
    inspector(air, '--ir'),
  )
  assert.deepEqual(cli(['get', 'schema', 'field']).value, inspector('--schema=field'))
  for (const [name, schema] of Object.entries({
    point: pointSchema,
    space: spaceSchema,
    sample: sampleSchema,
  }))
    assert.deepEqual(cli(['get', 'schema', name]).value, z.toJSONSchema(schema, { io: 'input' }))
})
test('read one location or forward a reusable measurement into another process for Kelvin conversion', () => {
  assert.deepEqual(read(station), here)
  assert.deepEqual(cli([...query, '--read-only']).value, quantity('degC', 1.5))
  const raw = processRun([...query, '--emit', 'measure', '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), sample(ridge, here))
  const converted = processRun(
    ['compose', 'measure', 'convert', '--stdin', '--to', 'K', '--pass-through'],
    raw.stdout,
  )
  assert.equal(converted.status, 0, converted.stderr + converted.stdout)
  assert.deepEqual(
    cli(['query', 'measure', '--stdin'], 0, converted.stdout).value,
    quantity('K', 274.65),
  )
  const fetch = ['query', 'field', '--stdin', '--point', station]
  for (const filter of ['nearest', 'linear', 'monotone']) {
    const ground = { ...ridge, unit: 'm', values: [100, 120, 140, 140, 160, 180], filter }
    assert.deepEqual(cli(fetch, 0, stringify(ground)).value, unwrap(compileField(ground).read(here)))
  }
  const clamped = {
    ...ridge,
    edge: 'clamp',
    lattice: { ...ridge.lattice, z: { ...ridge.lattice.z, max: 1 } },
  }
  assert.deepEqual(cli(fetch, 0, json(clamped)).value, quantity('degC', 5.5))
})
test('a field fault precedes the point read and preserves the cell or axis selected by the compiler', () => {
  for (const [field, code, path] of [
    [{ ...ridge, values: [0, 1, 2, 3, 4] }, 'field.shape', ['values']],
    [{ ...ridge, values: [0, 1, 2, -300, 3, 4] }, 'unit.absoluteZero', ['values', 3]],
    [
      { ...ridge, lattice: { ...ridge.lattice, x: { min: 0, max: 0, count: 3 } } },
      'field.axis',
      ['lattice', 'x', 'max'],
    ],
    [
      { ...ridge, lattice: { ...ridge.lattice, x: { min: 1, max: 1 + Number.EPSILON, count: 3 } } },
      'field.resolution',
      ['lattice', 'x', 'count'],
    ],
  ] as const) {
    const response = cli(['query', 'field', '--stdin', '--point', 'missing.json'], 1, json(field))
    assert.equal(response.error.code, code)
    assert.deepEqual(response.error.path, path)
    assert.equal(response.locations[0].file, '-')
    assert.deepEqual(response.locations[0].source, path)
  }
})
test('the field and the point are separate declarations, including when emitting an expression or rejecting multiple stdin operands', () => {
  const q = ['query', 'field', '--point', '-', '-f', air, '--emit', 'measure']
  for (const [at, code, path] of [
    [point(space('Bay', 'm'), 5, 2), 'field.space', ['space', 'id']],
    [point(space('Ridge', 'cm'), 5, 2), 'unit.mismatch', ['space', 'unit']],
    [{ ...here, z: 8 }, 'field.outside', ['z']],
    [{ ...here, x: 'bad' }, 'schema.invalid', ['x']],
  ] as const) {
    const r = cli(q, 1, stringify(at))
    assert.equal(r.error.code, code)
    assert.deepEqual(r.locations[0].path, path)
    assert.deepEqual(r.locations[0].source, path)
    assert.equal(r.locations[0].file, '-')
    assert.ok(!('value' in r))
  }
  assert.equal(cli(q, 1, '{"space":').error.code, 'input.syntax')
  assert.equal(cli(['query', 'field', '--stdin', '--point', '-'], 1).error.code, 'input.conflict')
})
test('field reads need the filesystem grant and do not read either operand on denial', async () => {
  const registry = createRegistry()
  const { command } = parseArgv(query, registry, 'ridge')
  const seen: string[] = []
  const host = {
    project: '.',
    read: async (file: string) => {
      seen.push(file)
      return json(read(file))
    },
  }
  const denied = await execute(command, { ...host, permissions: ['read'] }, registry)
  assert.equal(denied.ok, false)
  assert.deepEqual(seen, [])
  const response = await execute(command, { ...host, permissions: ['read', 'filesystem'] }, registry)
  assert.ok(response.ok, json(response))
  assert.deepEqual(response.value, quantity('degC', 1.5))
  assert.deepEqual(seen, [air, station])
})
