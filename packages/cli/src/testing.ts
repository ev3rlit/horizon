import { z } from 'zod'
import {
  compileTests,
  issue,
  testReportSchema,
  testSuiteSchema,
  type TestReport,
  type TestSuite,
} from './core.js'
import { readFile, runFile, passThrough } from './contracts.js'
import { readSource, source, type Diagnose } from './input.js'
import { ObservedFailure, reject, unwrap } from './protocol.js'
import { standardSchemas } from './core-schemas.js'
import { operation, type Resource } from './registry.js'

function list(suite: TestSuite) {
  return suite.tests.map((spec) => ({
    id: spec.id,
    kind: spec.kind,
    ...(spec.kind === 'calculation' && { rows: spec.rows.map((row) => row.id) }),
  }))
}

function complete(report: TestReport, suite: TestSuite, diagnose: Diagnose) {
  if (report.passed) return report
  const row = report.cases.find((row) => row.status !== 'passed')!
  const [first] = row.failures
  const { tick, cursor, target, stage, expected, actual, path, error } = first
  const label = row.rowId ? row.id + '.' + row.rowId : row.id
  const message = [
    label,
    stage,
    target,
    tick !== undefined && tick + ' µs',
    cursor !== undefined && '입력 커서 ' + cursor,
    expected !== undefined && '기대 ' + expected,
    actual !== undefined && '실제 ' + actual,
  ]
    .filter(Boolean)
    .join(' · ')
  const problem = issue(first.code, {
    kind: row.status === 'cancelled' ? 'cancelled' : 'failure',
    path,
    message,
    context: { id: row.id, ...(row.rowId && { rowId: row.rowId }) },
    ...(error && { cause: error }),
  })
  const locations = [...diagnose(problem)]
  const index = suite.tests.findIndex((test) => test.id === row.id)
  const spec = suite.tests[index]
  // Point at the condition and its concrete operand without inferring a cause.
  const related =
    spec.kind === 'calculation'
      ? ['tests', index, 'rows', spec.rows.findIndex((entry) => entry.id === row.rowId)]
      : spec.kind === 'world' &&
          cursor &&
          tick !== undefined &&
          Math.round(spec.recording.inputs[cursor - 1]?.at * 1e6) === tick
        ? ['tests', index, 'recording', 'inputs', cursor - 1]
        : undefined
  for (const site of [first.stagePath, related]) {
    if (!site || site.join('.') === path.join('.')) continue
    locations.push(...diagnose({ ...problem, path: site }))
  }
  throw new ObservedFailure(problem, testReportSchema.parse(report), locations)
}

const tests: Resource = {
  kind: 'test',
  aliases: ['tests'],
  summary: 'Declarative calculations, recorded games and isolated runtime programs',
  schemas: { tests: () => unwrap(standardSchemas.json('tests')) },
  async identifiers({ env, file }) {
    if (!file) return []
    const doc = await readSource(env, { file })
    return [...doc.interpret(compileTests).identifiers]
  },
  operations: [
    operation({
      ...readFile,
      verb: 'list',
      summary: 'List test IDs and table rows in declaration order',
      args: z.strictObject({ ...source, passThrough }),
      result: z.array(
        z.strictObject({
          id: z.string(),
          kind: z.enum(['calculation', 'world', 'runtime.test']),
          rows: z.array(z.string()).optional(),
        }),
      ),
      async run({ env }, args) {
        return list((await readSource(env, args)).interpret(compileTests).ir)
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate all test declarations, references and bindings without running a case',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        testSuiteSchema,
        z.strictObject({ valid: z.literal(true), tests: z.int().positive() }),
      ]),
      async run({ env }, args) {
        const { ir } = (await readSource(env, args)).interpret(compileTests)
        return args.passThrough ? ir : { valid: true, tests: ir.tests.length }
      },
    }),
    operation({
      ...runFile,
      verb: 'run',
      id: 'optional',
      summary: 'Run the suite or a named test or test.row and report the first mismatch',
      args: z.strictObject({ ...source, passThrough }),
      result: testReportSchema,
      async run({ command, env }, args) {
        const doc = await readSource(env, args)
        const plan = doc.interpret(compileTests)
        const { id } = command.resource
        if (id !== undefined && !plan.identifiers.includes(id))
          reject('test.unknown', ['resource', 'id'], '등록되지 않은 테스트입니다. ' + id, { id })
        return complete(plan.run({ id, signal: env.signal }), plan.ir, doc.diagnose)
      },
    }),
  ],
}

const report: Resource = {
  kind: 'test-report',
  summary: 'Recorded test outcomes including independent expectations and observed events',
  schemas: { 'test-report': () => unwrap(standardSchemas.json('testReport')) },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the structure and completeness of a saved test report',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        testReportSchema,
        z.strictObject({ valid: z.literal(true), total: z.int().positive() }),
      ]),
      async run({ env }, args) {
        const data = (await readSource(env, args)).interpret(testReportSchema.parse)
        return args.passThrough ? data : { valid: true, total: data.total }
      },
    }),
  ],
}
export const testResources = [tests, report]
