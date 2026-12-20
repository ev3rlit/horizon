import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  component,
  entity,
  entityResult,
  values,
  override,
  game,
  compileGame,
  ref,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'

const Health = component('Health', {
  type: 'struct',
  fields: {
    current: { type: 'integer', default: 50, min: 0 },
    maximum: { type: 'integer', default: 50, min: 1 },
  },
})
const Medic = entity('Medic', Health, values(Health, { current: 45 }), values(Health, { maximum: 50 }))
const supplies = (current: number) => values(Health, { current })
const compose = (verb: string, id = 'Medic') => [
  verb,
  'entity',
  id,
  '-f',
  'medic.json',
  '--with',
  '-',
  '--read-only',
]

test('replacement changes a supplied leaf in this placement and leaves inherited inputs untouched', async (t) => {
  const { run, dir } = await opening(t)
  const original = JSON.stringify(Medic, null, 2)
  const file = join(dir, 'medic.json')
  await writeFile(file, original)
  const change = (await run(['create', 'values', 'Health', '--stdin'], 0, { current: 47 })).value
  const revised = (await run(compose('override'), 0, change)).value
  const configured = entity('Medic', override(supplies(47)), Medic)
  assert.deepEqual(revised, configured)
  assert.deepEqual(revised.values, { Health: { current: 47, maximum: 50 } })
  const compiled = compileGame(game(configured)).create()
  assert.equal(compiled.read(ref('Medic', 'Health', 'current')), 47)
  const inherited = await run(compose('override', 'Healer'), 1, change)
  assert.equal(inherited.error.code, 'field.missing')
  const noLocalValues = entityResult('Healer', Medic, override(supplies(47)))
  assert.ok(!noLocalValues.ok)
  assert.deepEqual(inherited.error, noLocalValues.error)
  assert.deepEqual(inherited.locations[0].source, ['value'])
  const missing = await run(compose('override'), 1, values(Health, { bonus: 7 }))
  assert.equal(missing.error.code, 'field.missing')
  assert.deepEqual(missing.locations[0].source, ['value', 'bonus'])
  const child = (await run(compose('compose', 'Healer'), 0, change)).value
  assert.deepEqual(child, entity('Healer', Medic, supplies(47)))
  const list = (await run(compose('override'), 0, [change, values(Health, { maximum: 90 })])).value
  assert.deepEqual(list.values, { Health: { current: 47, maximum: 90 } })
  assert.equal(await readFile(file, 'utf8'), original)
})

test('duplicate local inputs identify both original source values with unmodified engine issues', async (t) => {
  const { run, dir } = await opening(t)
  await writeFile(join(dir, 'medic.json'), JSON.stringify(Medic, null, 2))
  for (const [verb, input, target, prior] of [
    ['compose', supplies(46), ['value', 'current'], ['values', 'Health', 'current']],
    ['override', [supplies(46), supplies(47)], [1, 'value', 'current'], [0, 'value', 'current']],
  ] as const) {
    const result =
      verb === 'compose'
        ? entityResult('Medic', Medic, supplies(46))
        : entityResult('Medic', Medic, override(supplies(46)), override(supplies(47)))
    assert.ok(!result.ok)
    const { error, locations } = await run(compose(verb), 1, input)
    assert.deepEqual(error, result.error)
    assert.equal(error.code, 'field.duplicate')
    assert.equal(locations.length, 2)
    assert.deepEqual(locations[0].path, error.path)
    assert.deepEqual(locations[1].path, error.context.previous)
    assert.equal(locations[0].file, '-')
    assert.equal(locations[1].file, verb === 'compose' ? 'medic.json' : '-')
    assert.deepEqual(locations[0].source, target)
    assert.deepEqual(locations[1].source, prior)
    for (const location of locations) assert.equal(location.match, 'exact')
    const explained = (
      await run(['explain', 'error', '--stdin'], 0, {
        protocolVersion: '1',
        requestId: 'model',
        ok: false,
        error,
        locations,
      })
    ).value
    assert.deepEqual(explained.locations, locations)
  }
})
