import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModelProjectSync, projectDigest } from 'everlight-engine/authoring'
import { EngineFault } from 'everlight-engine/result'
import { projectFunctions } from '../../packages/engine/src/modeling/project-functions'
import { ProjectOutput } from '../../packages/engine/src/modeling/project-output'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design'
import { read } from '../../examples/procedural-modeling/pickup/parameters'

function fixture(expression: unknown, ceiling?: number) {
  const { entry, files } = motorcycleProject()
  const main = files.find((f) => f.path === entry)!
  const module = files.find((f) => f.path === 'parts.json')!
  const root = JSON.parse(main.text)
  const definitions = JSON.parse(module.text)
  const define = (
    inputs: Record<string, unknown>,
    compose: unknown,
    parameters = Object.keys(inputs),
  ) => ({
    inputs,
    returns: 'expression',
    result: { parameters, compose },
  })
  Object.assign(definitions.functions, {
    constant: define({}, ['list', 1, 2, 3]),
    capture: define({ x: 'value' }, ['fn', ['y'], ['list', '$x', '$y']]),
    pair: define({ b: 'value', a: 'value' }, ['list', '$a', '$b'], ['a', 'b']),
    triangle: define({ x: 'value', y: 'value', z: 'value' }, ['list', '$x', '$y', '$z']),
    quad: define({ a: 'value', b: 'value', c: 'value', d: 'value' }, ['list', '$a', '$b', '$c', '$d']),
    fallback: {
      ...define({ x: 'value', y: { optional: true, fallback: ['+', '$x', '$gap'] } }, [
        'list',
        '$x',
        '$y',
      ]),
      let: { gap: 7 },
    },
    test: define({ data: 'record' }, expression),
  })
  module.text = JSON.stringify(definitions)
  root.lock.modules[module.path] = projectDigest(module.text)
  main.text = JSON.stringify(root)
  const source = read(readModelProjectSync({ entry, files }))
  const method = projectFunctions(
    source,
    ceiling === undefined ? source.limits : { ...source.limits, callDepth: ceiling },
  )(module.path, 'test')
  return (data: unknown = {}) => {
    const rows: number[] = []
    const reserve = ({ rows: n }: { rows?: number }) => {
      if (n !== undefined) rows.push(n)
    }
    const output = new ProjectOutput(false, () => assert.fail('A pure expression emitted geometry'))
    const result = method(output, [data], reserve)
    return { result, rows }
  }
}
const error = (code: string) => (e: unknown) =>
  e instanceof EngineFault && e.data.code === 'model.project.' + code

test('named calls, dynamic calls and captured parameters have distinct frames and exact positional order', () => {
  const run = fixture([
    'let',
    [
      ['left', ['call', '$capture', 10]],
      ['right', ['call', '$capture', 25]],
      ['dynamic', '$pair'],
    ],
    [
      'list',
      ['call', '$constant'],
      ['call', '$constant'],
      ['call', '$left', 3],
      ['call', '$right', 4],
      ['call', '$left', 9],
      ['call', '$pair', 1, 2],
      ['call', '$dynamic', 1, 2],
      ['call', '$triangle', 5, 4, 3],
      ['call', '$quad', 4, 3, 2, 1],
      ['call', '$pair', null, 0],
    ],
  ])
  const { result } = run()
  assert.deepEqual(result, [
    [1, 2, 3],
    [1, 2, 3],
    [10, 3],
    [25, 4],
    [10, 9],
    [1, 2],
    [1, 2],
    [5, 4, 3],
    [4, 3, 2, 1],
    [undefined, 0],
  ])
  assert.notEqual(result[0], result[1])
  assert.notEqual(result[0], run().result[0])
})

test('optional parameters still see outer constants and prior parameters, missing and extra inputs fail', () => {
  const run = fixture([
    'list',
    ['call', '$fallback', 5],
    ['call', '$fallback', 3, null],
    ['call', '$fallback', 5, 0],
  ])
  assert.deepEqual(run().result, [
    [5, 12],
    [3, 10],
    [5, 0],
  ])
  for (const args of [[], [1, 2, 3]])
    assert.throws(() => fixture(['call', '$fallback', ...args])(), error('type'))
  assert.throws(() => fixture(['call', '$pair', 1])(), error('type'))
  assert.throws(() => fixture(['call', '$constant', 1])(), error('type'))
})

test('literal and computed field reads enforce ownership, lazy branches, and forbidden properties', () => {
  const get = fixture(['get', '$data', 'height'])
  assert.equal(get({ height: 11 }).result, 11)
  assert.throws(() => get(Object.create({ height: 12 })), error('reference'))
  assert.throws(() => get(null), error('reference'))
  const indirect = fixture(['get', '$data', ['get', '$data', 'name']])
  assert.equal(indirect({ name: 'height', height: 20 }).result, 20)
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const data = { name: key, [key]: 42 }
    assert.throws(() => indirect(data), error('reference'))
    assert.throws(() => fixture(['get', '$data', key])(data), error('reference'))
    assert.equal(fixture(['choose', false, ['get', '$data', key], 9])(data).result, 9)
  }
})

test('argument lists preserve row effects, short-circuit evaluation and call depth', () => {
  const seq = fixture(['call', '$triangle', ['range', 0, 1], ['range', 0, 2], ['range', 0, 3]])
  assert.deepEqual(seq(), { result: [[0], [0, 1], [0, 1, 2]], rows: [1, 2, 3] })
  assert.deepEqual(fixture(['list', ['spread', ['range', 0, 2]], 3])(), {
    result: [0, 1, 3],
    rows: [2, 2],
  })
  assert.throws(() => fixture(['call', '$constant'], 1)(), error('limit'))
  assert.deepEqual(fixture(['call', '$constant'], 2)().result, [1, 2, 3])
  assert.equal(fixture(['choose', true, 12, ['call', '$constant']], 1)().result, 12)
})
