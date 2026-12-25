import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { declarationReader, declarationSource } from '../packages/engine/src/authoring'
import {
  component,
  entity,
  equals,
  game,
  gameTime,
  ref,
  seconds,
} from '../packages/engine/src/composition'
import {
  calculationTest,
  compileTests,
  compileTestsResult,
  expect,
  expectAt,
  stage,
  suite,
  worldTest,
} from '../packages/engine/src/testing'

const base = calculationTest(
  'cost',
  [{ id: 'row', inputs: { price: 8 } }],
  [stage('total', ref('price'))],
  expect(equals(ref('total'), 9)),
)
const metronome = game(
  entity(
    'Clock',
    component('duration', { type: 'number', unit: 's', default: 1 }),
    component('period', { type: 'number', unit: 'ms', default: 1000 }),
  ),
)
const world = worldTest(
  'clock',
  metronome,
  { through: 1 },
  expectAt(seconds(1), equals(ref('Clock', 'duration'), 1)),
)

test('A4: TypeScript, JSON and YAML produce the same report and point at the authored contract', () => {
  const spec = suite(base, world)
  const expected = compileTests(spec).run()
  const reader = declarationReader(compileTests)
  for (const format of ['json', 'yaml'] as const) {
    const text = format === 'json' ? JSON.stringify(spec) : stringify(spec)
    const report = reader[format](text).run()
    assert.deepEqual(report, expected)
    const source = declarationSource(text, format)
    const location = source.span(report.cases[0].failures[0].path)
    if (!location.ok) assert.fail(location.error.code)
    assert.deepEqual(location.value.source, ['tests', 0, 'checks', 0])
    const { start, end } = location.value
    assert.match(text.slice(start.offset, end.offset), /total/)
  }
})

test('A4: invalid declarations fail before execution at the same source location in both formats', () => {
  const stageAt = ['tests', 0, 'stages', 0, 'value']
  const checkAt = ['tests', 0, 'checks', 0]
  const cases: [unknown[], string, (string | number)[]][] = [
    [[base, base], 'test.duplicate', ['tests', 1, 'id']],
    [[{ ...base, rows: [...base.rows, ...base.rows] }], 'test.duplicate', ['tests', 0, 'rows', 1, 'id']],
    [[{ ...base, stages: [stage('total', ref('unknown'))] }], 'test.reference', stageAt],
    [[{ ...base, stages: [stage('total', gameTime())] }], 'test.clock', stageAt],
    [
      [
        {
          ...base,
          stages: [
            { id: 'total', value: { kind: 'call', id: 'missing', version: 1, options: null, args: [] } },
          ],
        },
      ],
      'operation.missing',
      stageAt,
    ],
    [
      [{ ...base, rows: [{ id: 'row', inputs: { price: 'wrong' } }] }],
      'schema.invalid',
      ['tests', 0, 'rows', 0, 'inputs', 'price'],
    ],
    [
      [{ ...world, checks: [{ ...world.checks[0], at: '1 minute' }] }],
      'schema.invalid',
      [...checkAt, 'at'],
    ],
    [
      [
        {
          ...world,
          checks: [expectAt(seconds(1), equals(ref('Clock', 'duration'), ref('Clock', 'period')))],
        },
      ],
      'unit.mismatch',
      [...checkAt, 'condition'],
    ],
    [
      [{ ...world, checks: [expectAt(seconds(1), equals(ref('Clock', 'missing'), 1))] }],
      'test.reference',
      [...checkAt, 'condition', 'left'],
    ],
    [
      [{ ...world, recording: { through: 1, inputs: [{ at: 1, event: 'missing' }] } }],
      'input.event',
      ['tests', 0, 'recording', 'inputs', 0],
    ],
  ]
  for (const [tests, code, path] of cases) {
    const input = { kind: 'tests', version: 1, tests }
    for (const format of ['json', 'yaml'] as const) {
      const text =
        format === 'json' ? JSON.stringify(input) : stringify(input, { aliasDuplicateObjects: false })
      const document = declarationSource(text, format)
      const value = document.read()
      if (!value.ok) assert.fail(value.error.code)
      const compiled = compileTestsResult(value.value)
      if (compiled.ok) assert.fail('accepted ' + code + ' at ' + path.join('.'))
      assert.equal(compiled.error.code, code)
      assert.deepEqual(compiled.error.path, path)
      const [where] = document.diagnose(compiled.error)
      assert.equal(where.match, 'exact')
      assert.deepEqual(where.source, path)
    }
  }
})

test('A4: foreign objects, accessors and cycles cannot become executable test documents', () => {
  let touched = false
  const object = {
    get tests() {
      touched = true
      return []
    },
  }
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  for (const value of [
    object,
    cyclic,
    {
      run: () => {
        touched = true
      },
    },
  ]) {
    assert.equal(compileTestsResult(value).ok, false)
  }
  assert.equal(touched, false)
})
