import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  add,
  equals,
  maximum,
  multiply,
  ref,
  verifyReplay,
  type ReplayFrame,
} from '../../../src/engine/composition/index.js'
import { standardSchemas } from '../../../src/engine/schemas/index.js'
import {
  calculationTest,
  compileTests,
  expect,
  readTests,
  stage,
  suite,
  testReportSchema,
} from '../../../src/engine/testing/index.js'
import { compileTrials, trials, trial } from '../../../src/engine/trials/index.js'
import { unwrap } from '../src/index.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

test('D2: a faulty table row is independently identifiable and rerunnable through both APIs', () => {
  const data = suite(
    calculationTest(
      'armor',
      [
        { id: 'hit', inputs: { attack: 100, armor: 30, expected: 70 } },
        { id: 'block', inputs: { attack: 50, armor: 50, expected: 1 } },
        { id: 'weak', inputs: { attack: 10, armor: 50, expected: 0 } },
      ],
      [stage('damage', maximum(0, add(ref('attack'), multiply(-1, ref('armor')))))],
      expect(equals(ref('damage'), ref('expected'))),
    ),
  )
  const serialized = JSON.stringify(data)
  const plan = compileTests(data)
  assert.deepEqual(plan.identifiers, ['armor', 'armor.hit', 'armor.block', 'armor.weak'])
  const result = cli(['run', 'test', '--stdin'], 1, serialized)
  const report = testReportSchema.parse(result.observed)
  assert.deepEqual(
    report.cases.map((c) => [c.rowId, c.status, c.trace[0].values.damage]),
    [
      ['hit', 'passed', 70],
      ['block', 'failed', 0],
      ['weak', 'passed', 0],
    ],
  )
  assert.deepEqual(report, plan.run())
  assert.deepEqual(result.error.path, ['tests', 0, 'checks', 0])
  assert.deepEqual(result.locations[1].path, ['tests', 0, 'rows', 1])
  const retry = cli(['run', 'test', 'armor.block', '--stdin'], 1, serialized)
  assert.deepEqual(retry.observed, plan.run('armor.block'))
  assert.deepEqual(retry.observed.cases, [report.cases[1]])
  assert.equal(retry.observed.cases[0].failures[0].expected, 1)
  assert.equal(retry.observed.cases[0].failures[0].actual, 0)
  assert.equal(cli(['run', 'test', 'armor.hit', '--stdin'], 0, serialized).value.total, 1)
  assert.equal(cli(['run', 'test', 'armor.absent', '--stdin'], 1, serialized).error.code, 'test.unknown')
  assert.equal(cli(['validate', 'test-report', '--stdin'], 0, JSON.stringify(report)).value.total, 3)
  const partial = { ...report, cases: report.cases.slice(0, 1) }
  assert.equal(cli(['validate', 'test-report', '--stdin'], 1, JSON.stringify(partial)).ok, false)
})

test('D2: legacy trials, replay and verification still observe a deterministic but wrong hit', async (t) => {
  const { dir, call } = await project(t)
  const text = await readFile(
    join(root, 'docs/features/testing-framework/examples/wrong-hit.tests.yaml'),
    'utf8',
  )
  const [spec] = readTests(parse(text)).tests
  if (spec.kind !== 'world') assert.fail()
  const { game, recording } = spec
  const group = trials(game, ref('Player', 'hp'), trial('hit', recording))
  const results = call(['run', 'trials', '--stdin'], 0, JSON.stringify(group)).value
  assert.deepEqual(results, unwrap(compileTrials(group).run()))
  const trace = unwrap(results[0].result)
  assert.deepEqual(trace.ticks, [0, 500000, 1000000])
  assert.deepEqual(trace.values['Player.hp'], [100, 80, 80])
  await writeFile(join(dir, 'hit.json'), JSON.stringify(game))
  const command = ['recording', '--game', 'hit.json', '--stdin']
  const record = JSON.stringify(recording)
  const verified = call(['verify', ...command], 0, record).value
  assert.deepEqual(verified, unwrap(verifyReplay(game, recording)))
  assert.equal(verified.errors, 0)
  assert.equal(verified.interruptions, 0)
  const frames = call(['replay', ...command], 0, record).value.frames as ReplayFrame[]
  assert.deepEqual(
    frames.map((f) => [f.tick, f.state.values['Player.hp']]),
    [
      [0, 100],
      [500000, 80],
      [1000000, 80],
    ],
  )
  const report = call(['run', 'test', 'hit', '--stdin'], 1, text).observed
  assert.equal(report.cases[0].failures.length, 1)
  assert.equal(report.cases[0].failures[0].expected, 70)
  assert.equal(report.cases[0].failures[0].actual, 80)
})

test('D2: registered test input and report schemas are the same documents in the CLI and SDK', () => {
  for (const [name, id, kind] of [
    ['tests', 'tests', 'tests'],
    ['test-report', 'testReport', 'testReport'],
  ]) {
    assert.equal(standardSchemas.match(kind)?.id, id)
    assert.deepEqual(cli(['get', 'schema', name]).value, unwrap(standardSchemas.json(id)))
  }
})
