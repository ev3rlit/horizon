import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  accelerationRange,
  convert,
  difference,
  measureResult,
  normalized,
  per,
  quantity,
  remap,
  sum,
  times,
  unitSchema,
} from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'

const meters = quantity('m', 100)
const seconds = quantity('s', 5)
const velocity = per(meters, seconds)
const pace = convert(velocity, 'km/h')
const create = ['create', 'measure']
const check = ['validate', 'measure', '--stdin']
const evaluate = ['query', 'measure', '--stdin']
const compose = ['compose', 'measure']
const json = (input: unknown) => JSON.stringify(input, null, 2)
const yaml = (value: unknown) =>
  '\uFEFF# 🚲 속도\r\n' + stringify(value, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n')
const span = (body: string, loc: { start: { offset: number }; end: { offset: number } }) =>
  body.slice(loc.start.offset, loc.end.offset)
function inspector(args: string[], code = 0) {
  const report = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(report.status, code, report.stderr + report.stdout)
  return JSON.parse(report.stdout)
}

test('quantity, arithmetic and conversion compose as data and agree with the engine inspector and schema', async (t) => {
  const { dir, call, flags } = await project(t)
  const text = yaml(seconds)
  await writeFile(join(dir, 'time.yaml'), text)
  const raw = processRun([...create, '--unit', 'm', '--value', '100', '--pass-through', ...flags])
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.equal(raw.stderr, '')
  assert.deepEqual(JSON.parse(raw.stdout), meters)
  const ratio = call([...compose, 'per', '--stdin', '--with', 'time.yaml'], 0, raw.stdout)
  assert.deepEqual(ratio.value, velocity)
  const speed = call([...compose, 'convert', '--to', 'km/h', '--stdin'], 0, json(ratio.value)).value
  assert.deepEqual(speed, pace)
  const file = join(dir, 'speed.json')
  await writeFile(file, json(speed))
  assert.deepEqual(call(check, 0, json(speed)).value, { valid: true, unit: 'km/h' })
  const expr = processRun([...check, '--pass-through'], json(speed))
  assert.equal(expr.status, 0, expr.stderr)
  assert.deepEqual(JSON.parse(expr.stdout), inspector([file, '--ir']))
  const measured = call(evaluate, 0, expr.stdout).value
  assert.deepEqual(measured, quantity('km/h', 72))
  assert.deepEqual(measured, inspector([file]).value)
  assert.deepEqual(call(['get', 'schema', 'measure']).value, inspector(['--schema=measure']))
  assert.equal(await readFile(join(dir, 'time.yaml'), 'utf8'), text)
  const numerator = call(
    [...compose, 'times', '--stdin', '--with', 'time.yaml'],
    0,
    json(velocity),
  ).value
  assert.deepEqual(numerator, times(velocity, seconds))
  assert.deepEqual(call(evaluate, 0, json(numerator)).value, meters)
  for (const [op, expected] of [
    ['sum', sum(seconds, seconds)],
    ['difference', difference(seconds, seconds)],
  ] as const) {
    assert.deepEqual(
      call([...compose, op, '-f', 'time.yaml', '--with', '-'], 0, json(seconds)).value,
      expected,
    )
  }
})
test('normalized ranges and signed values stay portable across a direct read-only SDK host and CLI', async (t) => {
  const { dir, call } = await project(t)
  const table = { from: normalized(), to: accelerationRange(2, 20) }
  const path = 'gravity.yaml'
  await writeFile(join(dir, path), yaml(table))
  const raw = quantity('normalized', 0.5)
  const registry = createRegistry()
  const args = [...compose, 'remap', '--stdin', '--with', path, '--request-id', 'weight']
  const seen: string[] = []
  const actual = await execute(
    parseArgv(args, registry, 'weight').command,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      stdin: async () => json(raw),
      read: async (file) => {
        seen.push(file)
        return yaml(table)
      },
    },
    registry,
  )
  assert.deepEqual(actual, call(args, 0, json(raw)))
  const expected = remap(raw, table.from, table.to)
  assert.ok(actual.ok)
  assert.deepEqual(actual.value, expected)
  assert.deepEqual(seen, [path])
  assert.deepEqual(call(evaluate, 0, yaml(expected)).value, quantity('m/s2', 11))
  const zero = cli([...create, '--unit', 'm', '--value', '-0']).value
  assert.equal(Object.is(zero.value, 0), true)
  assert.deepEqual(cli([...create, '--unit', 'm/s', '--value', '-3']).value, quantity('m/s', -3))
  for (const unit of unitSchema.options) {
    const response = await execute(
      parseArgv([...create, '--unit', unit, '--value', '1'], registry, 'x').command,
      {
        project: '.',
        permissions: ['read'],
        read: async () => assert.fail('quantities need no external data'),
      },
      registry,
    )
    assert.ok(response.ok)
    assert.deepEqual(response.value, unwrap(measureResult(quantity(unit, 1))))
  }
})
test('keep arithmetic and nested range failures intact and point at the exact operand across files', async (t) => {
  const { dir, call } = await project(t)
  const file = 'speed.yaml'
  const broken = per(meters, quantity('s', 0))
  const bad = yaml(broken)
  await writeFile(join(dir, file), bad)
  const response = call(evaluate, 1, bad)
  const problem = measureResult(broken)
  assert.ok(!problem.ok)
  assert.deepEqual(response.error, problem.error)
  assert.equal(response.error.code, 'math.divideByZero')
  assert.deepEqual(response.locations[0].source, ['right'])
  assert.match(span(bad, response.locations[0]), /value: 0/)
  const secondary = call([...compose, 'times', '--stdin', '--with', file], 1, json(seconds))
  assert.deepEqual(secondary.error.path, ['right', 'right'])
  const point = secondary.locations[0]
  assert.equal(point.file, file)
  assert.deepEqual(point.source, ['right'])
  assert.equal(span(bad, point), span(bad, response.locations[0]))
  const primary = call([...compose, 'times', '-f', file, '--with', '-'], 1, json(seconds))
  assert.deepEqual(primary.error.path, ['left', 'right'])
  assert.equal(primary.locations[0].file, file)
  const mismatch = call([...compose, 'sum', '-f', 'game.yaml', '--with', '-'], 1, json(seconds))
  assert.equal(mismatch.locations[0].file, 'game.yaml')
  await writeFile(join(dir, 'length.json'), json(meters))
  const args = ['-f', 'length.json']
  const other = call([...compose, 'sum', ...args, '--with', '-'], 1, json(seconds))
  assert.equal(other.error.code, 'unit.mismatch')
  assert.equal(other.locations[0].file, '-')
  assert.deepEqual(other.locations[0].source, [])
  const to = call([...compose, 'convert', ...args, '--to', 's'], 1)
  assert.equal(to.error.code, 'unit.conversion')
  assert.deepEqual(to.error.path, ['to'])
  assert.equal(to.locations, undefined)
  const invalid = yaml({ from: { unit: 'm', min: 0, max: 1 }, to: { unit: 'm/s2', min: 9, max: 9 } })
  const range = call([...compose, 'remap', ...args, '--with', '-'], 1, invalid)
  assert.equal(range.error.code, 'unit.range')
  assert.deepEqual(range.locations[0].source, ['to', 'max'])
  assert.equal(range.locations[0].file, '-')
  assert.equal(span(invalid, range.locations[0]), '9')
})
test('reject incompatible option groups, unsupported operations, overflow, malformed and invalid quantities', () => {
  const op = [...compose, 'per', '--stdin']
  assert.equal(cli(op, 1, 'cut').error.code, 'input.required')
  assert.equal(cli([...op, '--with', '-'], 1, 'cut').error.code, 'input.conflict')
  assert.equal(
    cli([...op, '--to', 'm', '--with', 'missing.json'], 1, 'cut').error.code,
    'input.conflict',
  )
  assert.equal(cli([...compose, 'convert', '--stdin'], 1, 'cut').error.code, 'input.required')
  assert.equal(
    cli([...compose, 'convert', '--to', 'm', '--with', 'missing.json', '--stdin'], 1, 'cut').error.code,
    'input.conflict',
  )
  assert.equal(cli([...create, '--unit', 'miles', '--value', '1'], 1).error.code, 'schema.invalid')
  assert.equal(cli([...create, '--unit', 'normalized', '--value', '2'], 1).error.code, 'unit.normalized')
  assert.equal(cli(evaluate, 1, '{"kind":').error.code, 'input.syntax')
  for (const [value, code] of [
    [{ kind: 'per', left: meters, right: quantity('kg', 3) }, 'unit.operation'],
    [times(quantity('ratio', 1e308), quantity('m', 2)), 'math.nonFinite'],
    [remap(quantity('normalized', 1.1), normalized(), accelerationRange(2, 20)), 'unit.normalized'],
  ] as const)
    assert.equal(cli(check, 1, json(value)).error.code, code)
})
