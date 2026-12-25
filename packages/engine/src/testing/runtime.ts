import type { CompileOptions } from '../composition/algebra.js'
import { ticks } from '../chrono/ticks.js'
import { compile, linked } from '../declaration/compiler.js'
import { analyze, execute } from '../declaration/operations.js'
import { run, close, current, resolve } from '../declaration/state.js'
import { atPath } from '../worlds/definition.js'
import type { SourcePath } from '../result.js'
import { assertion, invalid } from './checks.js'
import type { Recorder } from './report.js'
import type { RuntimeTest } from './schema.js'
import { bindFields } from './world.js'

/** Compile the entire script with the same field, unit and access checks used
 * by recorded tests and the runtime. Only a selected case starts a session. */
export function linkRuntime(spec: RuntimeTest, base: SourcePath, options: CompileOptions) {
  const { project, target } = spec.given
  const plan = atPath([...base, 'given', 'project'], () => compile(project, options))
  const program = atPath([...base, 'when'], () => analyze(plan, spec.when))
  if (!Object.hasOwn(plan.ir.instances, target.id) || program.removed.includes(target.id))
    invalid('test.reference', [...base, 'given', 'target', 'id'])
  const instance = plan.ir.instances[target.id]
  const game = linked(plan).definition(instance.definition).plan
  const { fields, compiler, types } = bindFields(game, options)
  const checks = spec.checks.map(({ condition }, i) => {
    const path = [...base, 'checks', i]
    const test = assertion(compiler, condition, path)
    types.predicate(condition, [...path, 'condition'])
    return test
  })
  return (record: Recorder) => {
    record.row.seed = instance.seed
    record.row.columns = [...fields.keys()]
    record.check()
    const session = atPath([...base, 'given', 'project'], () => run(plan))
    try {
      atPath([...base, 'when'], () => execute(session, spec.when))
      const live = current(session)
      const handle = resolve(live, target)
      const tick = ticks(live.inspect(handle).time)
      const values = Object.fromEntries(
        Array.from(fields, ([key, field]) => [key, live.read(handle, field)]),
      )
      const frame = { tick, cursor: 0, values }
      record.record(frame)
      for (const error of live.diagnostics())
        record.fail({ code: 'test.unhandled', path: [...base, 'when'], tick, error })
      for (const verify of checks) verify(record, frame)
    } finally {
      close(session)
    }
  }
}
