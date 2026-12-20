import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  celsius,
  kelvin,
  temperatureDelta,
  difference,
  convert,
  sum,
} from '../../../src/engine/units/index.js'
import { project } from './sessions.js'
import { cli } from './process.js'

const json = (value: unknown) => JSON.stringify(value, null, 2)
const query = ['query', 'measure', '--stdin']
test('weather station readings preserve the difference between absolute temperature and a signed change', async (t) => {
  const { call, dir } = await project(t)
  const low = call(['create', 'measure', '--unit', 'degC', '--value', '-12']).value
  assert.deepEqual(low, celsius(-12))
  await writeFile(join(dir, 'dawn.json'), json(low))
  const rise = call(
    ['compose', 'measure', 'difference', '--stdin', '--with', 'dawn.json'],
    0,
    json(celsius(8)),
  ).value
  assert.deepEqual(rise, difference(celsius(8), celsius(-12)))
  assert.deepEqual(call(query, 0, json(rise)).value, temperatureDelta(20))
  await writeFile(join(dir, 'rise.json'), json(rise))
  const forecast = call(
    ['compose', 'measure', 'sum', '--stdin', '--with', 'rise.json'],
    0,
    json(celsius(-5)),
  ).value
  const converted = call(
    ['compose', 'measure', 'convert', '--stdin', '--to', 'K'],
    0,
    json(forecast),
  ).value
  assert.deepEqual(converted, convert(sum(celsius(-5), difference(celsius(8), celsius(-12))), 'K'))
  assert.deepEqual(call(query, 0, json(converted)).value, kelvin(288.15))
  const wrong = call(
    ['compose', 'measure', 'sum', '--stdin', '--with', 'dawn.json'],
    1,
    json(celsius(10)),
  )
  assert.equal(wrong.error.code, 'unit.operation')
})
test('absolute zero and signed changes are checked by the same core for YAML, JSON, and CLI options', () => {
  const create = (unit: string, n: number, status: number) =>
    cli(['create', 'measure', '--unit', unit, '--value', String(n)], status)
  assert.deepEqual(create('deltaK', -5, 0).value, temperatureDelta(-5))
  assert.deepEqual(create('degC', -273.15, 0).value, celsius(-273.15))
  assert.equal(create('K', -1, 1).error.code, 'unit.absoluteZero')
  const value = cli(query, 1, 'kind: quantity\nunit: degC\nvalue: -274\n')
  assert.equal(value.error.code, 'unit.absoluteZero')
  assert.deepEqual(value.locations[0].source, ['value'])
  assert.equal(
    cli(query, 1, json(difference(kelvin(2), temperatureDelta(3)))).error.code,
    'unit.absoluteZero',
  )
  assert.equal(
    cli(['compose', 'measure', 'convert', '--stdin', '--to', 'K'], 1, json(temperatureDelta(-3))).error
      .code,
    'unit.conversion',
  )
})
