import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { evaluateIntent, solveIntent, editScenario } from '../../../src/engine/intent/index.js'
import { gameFeatures } from '../../../works/library.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, root, processRun } from './process.js'
import { project, pin } from './sessions.js'

const file = 'works/scout.intent.yaml'
const spec = parse(readFileSync(root + file, 'utf8'))
const host = { features: gameFeatures }
const solve = ['solve', 'intent', '-f', file]
test('feature search uses the public typed library and registered schema discovery', () => {
  const results = cli(['find', 'capabilities', '--query', 'HEAT pace']).value
  assert.deepEqual(
    results,
    gameFeatures.search('HEAT pace').map(({ use, input }) => ({ id: use, options: input })),
  )
  assert.equal(results[0].id, 'traveller')
  assert.deepEqual(cli(['find', 'capabilities', '--query', 'does-not-exist']).value, [])
  assert.equal(cli(['get', 'schema', 'intent']).value.properties.kind.const, 'intent')
})
test('a failing assertion retains the direct observation, solving agrees with inspector, SDK and two independent replays', async () => {
  const expected = evaluateIntent(spec, host)
  assert.ok(expected.ok)
  const failed = cli(['test', 'intent', '-f', file], 1)
  assert.equal(failed.error.code, 'intent.unsatisfied')
  assert.deepEqual(failed.error.path, ['goals', 0])
  assert.deepEqual(failed.observed, expected.value)
  assert.equal(expected.value.checks[0].actual, 71)
  const candidate = solveIntent(spec, host)
  assert.ok(candidate.ok)
  const result = cli([...solve, '--request-id', 'intent-1'])
  assert.deepEqual(result.value, candidate.value)
  assert.equal(result.value.tried, 4)
  assert.equal(result.value.report.checks[0].actual, 65)
  assert.equal(result.value.report.outputs.filter((e: { name: string }) => e.name === 'cold').length, 1)
  assert.equal(result.value.verification.outputs, 1)
  const registry = createRegistry()
  assert.deepEqual(
    await execute(
      parseArgv(solve, registry, 'intent-1').command,
      { ...localEnvironment(root), project: '.' },
      registry,
    ),
    result,
  )
  const reference = processRun([file, '--solve'], '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(reference.status, 0)
  assert.deepEqual(JSON.parse(reference.stdout), candidate)
  const stream = processRun([...solve, '--pass-through'])
  assert.equal(stream.status, 0)
  assert.deepEqual(JSON.parse(stream.stdout), candidate.value.ir)
  const replay = cli(['replay', 'scenario', '--stdin', '--at', '8s'], 0, stream.stdout)
  assert.deepEqual(replay.value.outputs, candidate.value.report.outputs)
  const ok = cli(
    ['test', 'intent', '--stdin'],
    0,
    JSON.stringify({ ...spec, source: candidate.value.source }),
  ).value
  assert.deepEqual(ok, candidate.value.report)
})
test('candidate and frame budgets, unsatisfiable choices and invalid signal paths are core errors', () => {
  for (const [args, input, code] of [
    [['--candidates', '2'], spec, 'intent.budget'],
    [['--frames', '1'], spec, 'intent.budget'],
    [[], { ...spec, choices: [] }, 'intent.unsatisfied'],
    [
      [],
      {
        ...spec,
        goals: [{ ...spec.goals[0], signal: { kind: 'ref', entity: 'Scout', component: 'water' } }],
      },
      'intent.signal',
    ],
  ] as const) {
    assert.equal(cli(['solve', 'intent', '--stdin', ...args], 1, JSON.stringify(input)).error.code, code)
  }
  const invalid = processRun([...solve, '--candidates', '1', '--pass-through'])
  assert.equal(invalid.status, 1)
  assert.equal(invalid.stdout, '')
})
test('scenario edits check both the file digest and the option guard, recompile before writing and accept the core inverse', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'story.yaml'),
    before = stringify(spec.source)
  await writeFile(path, before)
  const solution = solveIntent(spec, host)
  assert.ok(solution.ok)
  const { change, undo, source } = solution.value
  const stream = processRun([...solve, '--emit', 'change', '--pass-through'])
  assert.deepEqual(JSON.parse(stream.stdout), change)
  const args = ['scenario', '-f', 'story.yaml', '--change', '-']
  const plan = call(['plan', ...args], 0, stream.stdout).value
  assert.deepEqual(call(['apply', ...args, '--read-only', '--dry-run'], 0, stream.stdout).value, plan)
  assert.equal(await readFile(path, 'utf8'), before)
  assert.equal(call(['apply', ...args], 1, stream.stdout).error.code, 'revision.required')
  const wrong = JSON.stringify({
    ...change,
    edits: [{ ...change.edits[0], to: { exists: true, value: -1 } }],
  })
  call(['apply', ...args, ...pin(plan.baseRevision)], 1, wrong)
  assert.equal(await readFile(path, 'utf8'), before)
  const applied = call(['apply', ...args, ...pin(plan.baseRevision)], 0, stream.stdout).value
  assert.deepEqual(applied, { ...plan, applied: true })
  assert.deepEqual(parse(await readFile(path, 'utf8')), source)
  assert.equal(
    call(['apply', ...args, ...pin(plan.baseRevision)], 1, stream.stdout).error.code,
    'revision.conflict',
  )
  assert.equal(
    call(['apply', ...args, ...pin(plan.nextRevision)], 1, stream.stdout).error.code,
    'intent.conflict',
  )
  const original = editScenario(source, undo)
  assert.ok(original.ok)
  call(['apply', ...args, ...pin(plan.nextRevision)], 0, JSON.stringify(undo))
  assert.deepEqual(parse(await readFile(path, 'utf8')), original.value)
})
