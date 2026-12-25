/**
 * State goals for a scenario and search allowed option values for a combination that meets them.
 * @module
 */
import { z } from 'zod'
import { compileScenarioResult, type ScenarioSources, type Scenario } from '../scenario.js'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type EngineIssue, type SourcePath } from '../result.js'
import { keyOf, ticks } from '../composition/plan.js'
import { verifyReplay } from '../composition/verifier.js'
import type { Trace, Output } from '../composition/simulation.js'
import { changes, inverse, editScenario } from './edit.js'
import { intentSchema, type Intent } from './schema.js'

export * from './schema.js'
export { editScenario } from './edit.js'

const limits = z.strictObject({
  candidates: z.int().positive().max(512).default(128),
  frames: z.int().positive().max(200000).default(32768),
})
export type Budget = z.input<typeof limits>
function budget(options: Budget) {
  const { candidates, frames } = limits.parse(options)
  let tried = 0,
    observed = 0
  function exhausted(path: SourcePath): never {
    throw new EngineFault(
      issue('intent.budget', {
        kind: 'rejection',
        path,
        context: { candidates, frames, tried, observed },
      }),
    )
  }
  return {
    enter() {
      if (tried >= candidates) exhausted(['choices'])
      tried++
    },
    frame() {
      if (observed >= frames) exhausted(['goals'])
      observed++
    },
    counts() {
      return { tried, observed }
    },
  }
}
type Check = { tick: number; expected: number; actual: number; passed: boolean }
type Report = {
  passed: boolean
  checks: Check[]
  outputs: Output[]
  changes: Trace[]
  diagnostics: EngineIssue[]
  omitted: number
  frames: number
  unexpected?: EngineIssue
}
function parsed(document: unknown) {
  checkTree(document)
  return intentSchema.parse(document)
}
function evaluate(
  spec: Intent,
  source: Scenario,
  env: ScenarioSources,
  limit: ReturnType<typeof budget>,
) {
  const compilation = compileScenarioResult(source, env)
  if (!compilation.ok)
    throw new EngineFault({ ...compilation.error, path: ['source', ...compilation.error.path] })
  const program = compilation.value,
    { ir, plan } = program
  const samples = spec.goals.map((goal, i) => {
    if (goal.kind === 'value' && (!goal.signal.entity || !plan.has(goal.signal)))
      throw new EngineFault(
        issue('intent.signal', {
          phase: 'compile',
          path: ['goals', i, 'signal'],
          context: { signal: keyOf(goal.signal) },
        }),
      )
    if (
      goal.kind === 'output' &&
      !plan.graph.rules.some(
        (rule) =>
          (goal.entity === undefined || rule.entity === goal.entity) && rule.emits.includes(goal.name),
      )
    )
      throw new EngineFault(
        issue('intent.output', {
          phase: 'compile',
          path: ['goals', i, 'name'],
          context: { name: goal.name },
        }),
      )
    const at = attempt(() => program.elapsedAt(goal.at), 'validation', 'intent.time')
    if (!at.ok) throw new EngineFault({ ...at.error, path: ['goals', i, 'at', ...at.error.path] })
    return at.value
  })
  const recording = { samples, through: Math.max(...samples), inputs: ir.inputs, seed: ir.seed }
  const checks = spec.goals.map((goal, i): Check => ({
    tick: ticks(samples[i]),
    expected: goal.kind === 'value' ? goal.expected : goal.count,
    actual: 0,
    passed: false,
  }))
  const report: Report = {
    passed: false,
    checks,
    outputs: [],
    changes: [],
    diagnostics: [],
    frames: 0,
    omitted: 0,
  }
  function collect<T>(list: T[], values: T[]) {
    const room = 64 - list.length
    list.push(...values.slice(0, room))
    report.omitted += Math.max(0, values.length - room)
  }
  const seen = new Set<number>()
  const playback = program.replay({ samples, through: recording.through })
  if (!playback.ok) throw new EngineFault(playback.error)
  for (const frame of playback.value) {
    limit.frame()
    report.frames++
    collect(report.outputs, frame.outputs)
    collect(report.changes, frame.changes)
    collect(report.diagnostics, frame.diagnostics)
    let handled = false
    for (let i = 0; i < checks.length; i++) {
      const check = checks[i],
        goal = spec.goals[i]
      if (check.tick !== frame.tick) continue
      seen.add(i)
      if (goal.kind === 'value') check.actual = frame.state.values[keyOf(goal.signal)]
      else if (goal.kind === 'output') {
        for (const output of frame.outputs)
          if (
            output.name === goal.name &&
            (goal.entity === undefined || output.entity === goal.entity) &&
            (goal.value === undefined || output.value === goal.value)
          )
            check.actual++
      } else if (frame.error?.code === goal.code && frame.error.kind === goal.error) {
        check.actual++
        handled = true
      }
    }
    if (frame.error && (!handled || frame.error.kind === 'invariant')) report.unexpected ??= frame.error
  }
  checks.forEach((check, i) => {
    const goal = spec.goals[i]
    check.passed =
      seen.has(i) &&
      Math.abs(check.expected - check.actual) <= (goal.kind === 'value' ? goal.tolerance : 0)
  })
  report.passed = !report.unexpected && checks.every((check) => check.passed)
  return { report, recording, ir }
}
export function evaluateIntent(document: unknown, env: ScenarioSources = {}, options: Budget = {}) {
  return attempt(
    () => {
      const spec = parsed(document)
      return freeze(evaluate(spec, spec.source, env, budget(options)).report)
    },
    'validation',
    'intent.invalid',
  )
}
function mismatch(report: Report, counts: { tried: number; observed: number }) {
  const index = report.checks.findIndex((item) => !item.passed)
  return issue('intent.unsatisfied', {
    kind: 'rejection',
    path: index < 0 ? ['source', 'inputs'] : ['goals', index],
    context: { ...counts, ...(index >= 0 && report.checks[index]) },
    ...(report.unexpected && { cause: report.unexpected }),
  })
}
/** Only the host registers executable features. All candidates, observations,
 * patches and the winning standalone scenario remain portable data. */
export function solveIntent(document: unknown, env: ScenarioSources = {}, options: Budget = {}) {
  return attempt(
    () => {
      const spec = parsed(document),
        limit = budget(options)
      let invalid: EngineIssue | undefined,
        closest: Report | undefined,
        best = -1
      for (const change of changes(spec)) {
        limit.enter()
        const edited = editScenario(spec.source, change)
        if (!edited.ok) throw new EngineFault(edited.error)
        const source = edited.value
        const attemptRun = attempt(() => evaluate(spec, source, env, limit), 'compile', 'intent.invalid')
        if (!attemptRun.ok) {
          const { error } = attemptRun
          if (error.code === 'intent.budget' || error.kind === 'invariant') throw new EngineFault(error)
          invalid ??= error
          continue
        }
        const { report, recording, ir } = attemptRun.value
        if (report.passed) {
          const verified = verifyReplay(ir.game, recording, env)
          if (!verified.ok) throw new EngineFault(verified.error)
          return freeze({
            source,
            ir,
            change,
            undo: inverse(change),
            report,
            verification: verified.value,
            ...limit.counts(),
          })
        }
        if (report.unexpected?.kind === 'invariant') throw new EngineFault(report.unexpected)
        const score = report.checks.filter((check) => check.passed).length
        if (score > best) {
          closest = report
          best = score
        }
      }
      throw new EngineFault(closest ? mismatch(closest, limit.counts()) : invalid!)
    },
    'validation',
    'intent.invalid',
  )
}
