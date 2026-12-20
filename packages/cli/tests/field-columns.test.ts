import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import { compileField, point, space } from '../../../src/engine/field/index.js'
import { unwrap, createRegistry, execute, operationSchema } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const air = 'packages/cli/examples/ridge.air.json'
const station = 'packages/cli/examples/ridge.point.json'
const query = ['query', 'field', '-f', air]
const readings = [...query, '--columns', '-']
const route = { space: space('Ridge', 'm'), x: [-10, 5, 10], z: [0, 2, 4] }
const field = JSON.parse(readFileSync(root + air, 'utf8'))
const registry = createRegistry()
const input = (value: unknown) => JSON.stringify(value)
const parse = (args: string[]) => parseArgv(args, registry, 'route').command

test('column reads preserve point order, duplicates and the field unit, with one field and one operand read', async () => {
  const raw = processRun([...readings, '--pass-through'], stringify(route))
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), { unit: 'degC', values: [-10, 1.5, 8] })
  const schema = z.fromJSONSchema(cli(['get', 'schema', 'field-readings']).value)
  assert.ok(schema.safeParse(JSON.parse(raw.stdout)).success)
  const xs = [...route.x, 5, 5, -10, 2.1, -1.25, 1e-9],
    zs = [...route.z, 2, 2, 0, 1, 3.5, 1]
  for (const filter of ['nearest', 'linear', 'monotone']) {
    const data = { ...field, filter },
      plan = compileField(data)
    const seen: string[] = []
    const cmd = parse([...query, '--columns', 'route.json'])
    const response = await execute(
      cmd,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (key) => {
          seen.push(key)
          return input(key === air ? data : { space: route.space, x: xs, z: zs })
        },
      },
      registry,
    )
    assert.ok(response.ok, input(response))
    assert.deepEqual(seen, [air, 'route.json'])
    const expected = xs.map((x, i) => unwrap(plan.read(point(route.space, x, zs[i]))).value)
    assert.deepEqual(response.value, { unit: 'degC', values: expected })
    assert.deepEqual(
      [...unwrap(plan.readMany(route.space, Float64Array.from(xs), Float64Array.from(zs))).values],
      expected,
    )
  }
})
test('an invalid coordinate rejects the complete request and points at the failing item in the submitted array', () => {
  for (const [batch, code, path] of [
    [{ ...route, z: [0, 2, 5] }, 'field.outside', ['z', 2]],
    [{ ...route, x: [-10, -11, 11], z: [0, 5, 1] }, 'field.outside', ['x', 1]],
    [{ ...route, z: [0, 2] }, 'field.length', ['z']],
    [{ ...route, space: space('Beach', 'm') }, 'field.space', ['space', 'id']],
    [{ ...route, space: space('Ridge', 'km') }, 'unit.mismatch', ['space', 'unit']],
    [{ ...route, x: [-10, '?x', 10] }, 'schema.invalid', ['x', 1]],
  ] as const) {
    const out = cli(readings, 1, stringify(batch))
    assert.equal(out.error.code, code, input(out))
    assert.deepEqual(out.locations[0].source, path)
    assert.equal(out.locations[0].file, '-')
    assert.ok(!('value' in out))
    assert.ok(!out.observed)
  }
})
test('zero rows, repeated coordinates and the largest portable column page use real numeric input', async () => {
  const n = 65536
  for (const count of [0, n, n + 1]) {
    const data = { space: route.space, x: Array(count).fill(5), z: Array(count).fill(2) }
    const command = parse(readings)
    const response = await execute(
      command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async () => input(field),
        stdin: async () => input(data),
      },
      registry,
    )
    if (count > n) {
      assert.ok(!response.ok)
      assert.equal(response.error.code, 'schema.invalid')
      assert.deepEqual(response.locations?.[0].source, ['x'])
    } else {
      assert.ok(response.ok)
      assert.deepEqual(response.value, { unit: 'degC', values: Array(count).fill(1.5) })
    }
  }
})
test('a field request has exactly one sampling mode, checked while emitting and in the portable schema', () => {
  const accepts = z.fromJSONSchema(operationSchema(registry, 'query', 'field'))
  for (const argv of [
    [...query, '--point', station],
    readings,
    [...query, '--point', station, '--emit', 'measure'],
  ])
    assert.ok(accepts.safeParse(parse(argv)).success)
  for (const argv of [
    query,
    [...readings, '--point', station],
    [...readings, '--emit', 'measure'],
    [...readings, '--emit', 'quantity'],
  ]) {
    assert.equal(accepts.safeParse(parse(argv)).success, false)
    assert.equal(
      cli([...argv, '--emit-command'], 1).error.code,
      argv === query ? 'input.required' : 'input.conflict',
    )
  }
  assert.equal(cli(['query', 'field', '--stdin', '--columns', '-'], 1).error.code, 'input.conflict')
})
