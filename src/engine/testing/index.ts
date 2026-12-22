import type { CompileOptions } from '../composition/algebra.js'
import { freeze, walkData } from '../declarations.js'
import { asIssue, attempt } from '../result.js'
import { invalid } from './checks.js'
import { linkCalculation } from './calculation.js'
import { readTests, type TestCaseResult, type TestReport } from './schema.js'
import { linkWorld } from './world.js'

export * from './schema.js'

export function compileTests(source: unknown, options: CompileOptions = {}) {
  const ir = readTests(source)
  const ids = new Set<string>()
  const plans = ir.tests.flatMap((spec, i) => {
    const path = ['tests', i]
    if (ids.has(spec.id)) invalid('test.duplicate', [...path, 'id'])
    ids.add(spec.id)
    if (spec.kind === 'calculation') return linkCalculation(spec, path, options)
    return [{ id: spec.id, path, execute: linkWorld(spec, path, options) }]
  })
  function run(id?: string): TestReport {
    if (id !== undefined && !ids.has(id)) invalid('test.unknown', ['id'])
    const cases: TestCaseResult[] = []
    for (const plan of plans) {
      if (id !== undefined && id !== plan.id) continue
      const row: TestCaseResult = { id: plan.id, status: 'passed', checks: 0, trace: [], failures: [] }
      try {
        plan.execute(row)
      } catch (error) {
        row.failures.push({ code: 'test.interrupted', path: plan.path, error: asIssue(error) })
      }
      if (row.failures.length) row.status = 'failed'
      cases.push(row)
    }
    const passed = cases.every((row) => row.status === 'passed')
    walkData(cases)
    return freeze({ version: 1, kind: 'testReport', passed, cases })
  }
  return Object.freeze({ ir, run })
}
export type TestPlan = ReturnType<typeof compileTests>
export const compileTestsResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileTests(source, options), 'compile', 'test.invalid')
export const runTests = (source: unknown, id?: string) => compileTests(source).run(id)
