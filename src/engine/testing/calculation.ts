import type { CompileOptions } from '../composition/algebra.js'
import type { SourcePath } from '../result.js'
import { assertion, expressions, invalid } from './checks.js'
import type { Recorder } from './report.js'
import type { CalculationTest } from './schema.js'

/** All rows share an expression plan. Slots are bound in declaration order,
 * so neither a stage nor its contract can read a value from a later stage. */
export function linkCalculation(spec: CalculationTest, base: SourcePath, options: CompileOptions) {
  const columns = Object.keys(spec.rows[0].inputs)
  const ids = new Set<string>()
  for (const [i, row] of spec.rows.entries()) {
    const path = [...base, 'rows', i]
    if (ids.has(row.id)) invalid('test.duplicate', [...path, 'id'])
    ids.add(row.id)
    for (const key of columns) {
      if (!Object.hasOwn(row.inputs, key)) invalid('test.input', [...path, 'inputs', key])
    }
    if (Object.keys(row.inputs).length !== columns.length) invalid('test.input', [...path, 'inputs'])
  }
  const known = new Set(columns)
  const compiler = expressions(options, (ref, path) => {
    if (ref.entity || ref.path || !known.has(ref.component)) invalid('test.reference', path)
  })
  const names = new Set(spec.stages.map((step) => step.id))
  for (const [i, check] of spec.checks.entries()) {
    if (check.kind === 'stage' && !names.has(check.stage))
      invalid('test.stage', [...base, 'checks', i, 'stage'])
  }
  function contracts(stage?: string, stagePath?: SourcePath) {
    const checks = []
    for (const [i, check] of spec.checks.entries()) {
      if ((check.kind === 'stage' ? check.stage : undefined) !== stage) continue
      const path = [...base, 'checks', i]
      checks.push(assertion(compiler, check.condition, path, stagePath))
      if (compiler.usesClock()) invalid('test.clock', [...path, 'condition'])
    }
    return checks
  }
  const steps = spec.stages.map(({ id, value }, i) => {
    const path = [...base, 'stages', i]
    if (known.has(id)) invalid('test.duplicate', [...path, 'id'])
    const compute = compiler.expression(value, [...path, 'value'])
    if (compiler.usesClock()) invalid('test.clock', [...path, 'value'])
    known.add(id)
    return { id, compute, checks: contracts(id, path) }
  })
  const final = contracts()
  return spec.rows.map(({ id, inputs }, i) => ({
    id: spec.id,
    address: spec.id + '.' + id,
    path: [...base, 'rows', i],
    execute(current: Recorder) {
      const { row } = current
      row.rowId = id
      row.inputs = inputs
      current.check()
      const values = { ...inputs }
      const context = { tick: 0, payload: 0, values }
      for (const step of steps) {
        const value = step.compute(context)
        values[step.id] = value
        current.record({ stage: step.id, values: { [step.id]: value } })
        for (const verify of step.checks) verify(current, { stage: step.id, values })
      }
      for (const verify of final) verify(current, { values })
    },
  }))
}
