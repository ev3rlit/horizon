/**
 * Declare tests for games and calculations: expected values, invariants, rejections and event
 * counts.
 * @module
 */
import type { CompileOptions } from '../composition/algebra.js'
import { asIssue, attempt } from '../result.js'
import { invalid } from './checks.js'
import { linkCalculation } from './calculation.js'
import { reporter, type RunOptions } from './report.js'
import { readTests, type TestReport } from './schema.js'
import { fixture } from './fixture.js'
import { linkWorld } from './world.js'
import { linkRuntime } from './runtime.js'

export * from './schema.js'
export type { RunOptions } from './report.js'

export function compileTests(source: unknown, options: CompileOptions = {}) {
  const ir = readTests(source)
  const ids = new Set<string>()
  const replays = new Map<string, ReturnType<typeof fixture>['replay']>()
  const plans = ir.tests.flatMap((spec, i) => {
    const path = ['tests', i]
    if (ids.has(spec.id)) invalid('test.duplicate', [...path, 'id'])
    ids.add(spec.id)
    if (spec.kind === 'calculation') {
      const rows = linkCalculation(spec, path, options)
      for (const row of rows) ids.add(row.address)
      return rows
    }
    if (spec.kind === 'runtime.test')
      return [{ id: spec.id, address: spec.id, path, execute: linkRuntime(spec, path, options) }]
    const prepared = fixture(spec, path, options)
    replays.set(spec.id, prepared.replay)
    return [{ id: spec.id, address: spec.id, path, execute: linkWorld(spec, path, options, prepared) }]
  })
  function run(selection: string | RunOptions = {}): TestReport {
    const settings = typeof selection === 'string' ? { id: selection } : selection
    const { id } = settings
    if (id !== undefined && !ids.has(id)) invalid('test.unknown', ['id'])
    const report = reporter(settings)
    for (const plan of plans) {
      if (id !== undefined && id !== plan.id && id !== plan.address) continue
      const current = report.begin(plan.id, plan.path)
      try {
        plan.execute(current)
        current.check()
      } catch (error) {
        const reason = asIssue(error)
        if (reason.code === 'test.reportLimit') throw error
        const cancelled = reason.kind === 'cancelled'
        if (cancelled) current.row.status = 'cancelled'
        const last = current.row.trace.at(-1)
        current.fail({
          ...(last?.tick !== undefined && { tick: last.tick }),
          ...(last?.cursor !== undefined && { cursor: last.cursor }),
          code: cancelled ? 'test.cancelled' : 'test.interrupted',
          path: reason.path.length ? reason.path : plan.path,
          error: reason,
        })
      }
      report.end(current.row, plan.path)
    }
    return report.finish()
  }
  function replay(id: string) {
    const plan = replays.get(id)
    if (!plan) invalid(ids.has(id) ? 'test.notWorld' : 'test.unknown', ['id'])
    return plan
  }
  return Object.freeze({ ir, run, replay, identifiers: Object.freeze([...ids]) })
}
export type TestPlan = ReturnType<typeof compileTests>
export const compileTestsResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileTests(source, options), 'compile', 'test.invalid')
export const runTests = (source: unknown, selection?: string | RunOptions) =>
  compileTests(source).run(selection)
export function executeTests(source: unknown, options?: RunOptions) {
  const plan = compileTestsResult(source)
  return plan.ok ? attempt(() => plan.value.run(options), 'runtime', 'test.failed') : plan
}
