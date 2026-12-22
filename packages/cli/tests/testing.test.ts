import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compileTests, testReportSchema } from '../../../src/engine/testing/index.js'
import { cli, processRun, root } from './process.js'

const dir = 'docs/features/testing-framework/examples/'
const normal = dir + 'health.tests.yaml'
const broken = dir + 'wrong-hit.tests.yaml'
const load = (name: string) => readFileSync(root + name, 'utf8')
const run = ['run', 'test']
test('D1: the CLI lists, validates and runs the passing suite in declaration order', () => {
  assert.deepEqual(cli(['list', 'tests', '-f', normal]).value, [
    { id: 'hit', kind: 'world' },
    { id: 'rest', kind: 'world' },
  ])
  assert.deepEqual(cli(['validate', 'tests', '-f', normal]).value, { valid: true, tests: 2 })
  const response = cli([...run, '-f', normal])
  const report = testReportSchema.parse(response.value)
  assert.equal(report.passed, true)
  assert.deepEqual(
    report.cases.map((row) => row.trace.map((frame) => frame.values['Player.hp'])),
    [
      [100, 70, 70],
      [100, 100],
    ],
  )
  assert.deepEqual(report, compileTests(parse(load(normal))).run())
  const partial = structuredClone(report)
  delete partial.cases[0].trace[1].values['Player.hp']
  assert.equal(cli(['validate', 'test-report', '--stdin'], 1, JSON.stringify(partial)).ok, false)
})

test('D1: a failed suite returns one JSON envelope, exact source range and a repeatable single ID', () => {
  assert.equal(load(normal).replace('value: -30', 'value: -20'), load(broken))
  const result = cli([...run, '-f', broken], 1)
  assert.equal(result.error.code, 'test.mismatch')
  assert.deepEqual(result.error.path, ['tests', 0, 'checks', 1])
  assert.equal(result.locations[0].file, broken)
  assert.equal(result.locations[0].match, 'exact')
  assert.deepEqual(
    result.locations.map((loc: { path: (string | number)[]; start: { line: number } }) => [
      loc.path,
      loc.start.line,
    ]),
    [
      [['tests', 0, 'checks', 1], 34],
      [['tests', 0, 'recording', 'inputs', 0], 24],
    ],
  )
  const report = testReportSchema.parse(result.observed)
  assert.deepEqual(
    report.cases.map((r) => [r.id, r.status]),
    [
      ['hit', 'failed'],
      ['rest', 'passed'],
    ],
  )
  const [hit] = report.cases
  assert.deepEqual(
    hit.failures.map((f) => [f.tick, f.cursor, f.target, f.expected, f.actual]),
    [[500000, 1, 'Player.hp', 70, 80]],
  )
  assert.equal(hit.seed, 12345)
  const retry = cli([...run, hit.id, '-f', broken], 1)
  assert.deepEqual(retry.observed.cases, [hit])
  assert.deepEqual(retry.error, result.error)
  const text = processRun([...run, hit.id, '-f', broken])
  assert.equal(text.status, 1)
  assert.equal(text.stdout, '')
  for (const term of ['hit', '500000', 'Player.hp', '70', '80', 'wrong-hit.tests.yaml'])
    assert.ok(text.stderr.includes(term), text.stderr)
  assert.equal(cli([...run, 'rest', '-f', broken]).value.total, 1)
})

test('D1: invalid references and absent selections fail before any report can be mistaken for a pass', () => {
  const source = parse(load(normal))
  source.tests[0].checks[1].condition.left.component = 'missing'
  const invalid = cli([...run, '--stdin'], 1, JSON.stringify(source))
  assert.equal(invalid.error.code, 'test.reference')
  assert.deepEqual(invalid.error.path, ['tests', 0, 'checks', 1, 'condition', 'left'])
  assert.equal(invalid.locations[0].match, 'exact')
  assert.equal(invalid.observed, undefined)
  const unknown = cli([...run, 'absent', '-f', normal], 1)
  assert.equal(unknown.error.code, 'test.unknown')
  assert.deepEqual(unknown.error.path, ['resource', 'id'])
  assert.equal(unknown.observed, undefined)
})
