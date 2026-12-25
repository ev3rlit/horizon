import type { CompileOptions } from '../../packages/engine/src/composition/index.js'
import { asIssue } from '../../packages/engine/src/result.js'
import { compileTestsResult, type TestReport } from '../../packages/engine/src/testing/index.js'
import type { Case, Pattern, Task } from './tasks.js'

export type Verdict = {
  task: string
  passed: boolean
  /** The first gate that failed. Omitted for a passing solution. */
  stage?: 'load' | 'contract' | 'compile' | 'behavior'
  reasons: { case?: string; code: string; detail?: string }[]
  cases: { id: string; passed: boolean }[]
  /** Null when the task has no existing feature to rediscover. */
  reused: boolean | null
}

function contains(value: unknown, pattern: unknown): boolean {
  if (!pattern || typeof pattern !== 'object') return Object.is(value, pattern)
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(pattern))
    return Array.isArray(value) && pattern.every((item) => value.some((entry) => contains(entry, item)))
  return Object.entries(pattern).every(
    ([key, item]) => Object.hasOwn(value, key) && contains(Reflect.get(value, key), item),
  )
}
export function includes(declaration: unknown, pattern: Pattern): boolean {
  if (contains(declaration, pattern)) return true
  return (
    !!declaration &&
    typeof declaration === 'object' &&
    Object.values(declaration).some((child) => includes(child, pattern))
  )
}

/** Values of one column at the end of each named case. */
function endings(report: TestReport, names: readonly string[], key: string) {
  return names.map((name) => report.cases.find((row) => row.id === name)?.trace.at(-1)?.values[key])
}

/** An instant is only observed when it is sampled. Derive the samples from the
 * checks, so a case cannot declare one without the other. */
function sampled({ id, recording, checks }: Case) {
  const samples = checks.flatMap((check) => (check.kind === 'at' ? [check.at] : []))
  return { id, checks, recording: { ...recording, samples } }
}

/** Judge plain data against the hidden cases. The declaration crosses a JSON
 * boundary first, so a solution cannot smuggle host behavior into the game. */
export function judge(task: Task, declaration: unknown, options: CompileOptions = {}): Verdict {
  const verdict = (stage: Verdict['stage'], reasons: Verdict['reasons'], rest = {}): Verdict => ({
    task: task.id,
    passed: false,
    stage,
    reasons,
    cases: [],
    reused: null,
    ...rest,
  })
  let game: unknown
  try {
    const text = JSON.stringify(declaration)
    if (text === undefined) return verdict('contract', [{ code: 'eval.missingGame' }])
    game = JSON.parse(text)
  } catch (error) {
    return verdict('contract', [{ code: 'eval.notData', detail: String(error) }])
  }
  const reused = task.reuses?.some((pattern) => includes(game, pattern)) ?? null
  const missing = (task.required ?? []).filter((pattern) => !includes(game, pattern))
  if (missing.length)
    return verdict(
      'contract',
      missing.map((pattern) => ({ code: 'eval.missingStructure', detail: JSON.stringify(pattern) })),
      { reused },
    )
  const plan = compileTestsResult(
    {
      kind: 'tests',
      version: 1,
      tests: task.cases.map((item) => ({ kind: 'world', game, ...sampled(item) })),
    },
    options,
  )
  if (!plan.ok) {
    const { code, path, message } = plan.error
    return verdict('compile', [{ code, detail: path.join('.') + (message ? ' · ' + message : '') }], {
      reused,
    })
  }
  let report: TestReport
  try {
    // 2,000 recorded draws exceed the default report budget.
    report = plan.value.run({ maxReportNodes: 4_000_000 })
  } catch (error) {
    return verdict('behavior', [{ code: asIssue(error).code }], { reused })
  }
  const reasons: Verdict['reasons'] = report.cases.flatMap((row) =>
    row.failures.slice(0, 3).map(({ code, target, expected, actual, error }) => ({
      case: row.id,
      code,
      detail: [
        target,
        expected !== undefined && `기대 ${expected}`,
        actual !== undefined && `실제 ${actual}`,
      ]
        .concat(error?.code)
        .filter(Boolean)
        .join(' · '),
    })),
  )
  if (task.varies) {
    const { cases, entity, component } = task.varies
    if (new Set(endings(report, cases, entity + '.' + component)).size < 2)
      reasons.push({ code: 'eval.notRandom', detail: entity + '.' + component })
  }
  const passed = !reasons.length
  return {
    task: task.id,
    passed,
    ...(!passed && { stage: 'behavior' as const }),
    reasons,
    cases: report.cases.map((row) => ({ id: row.id, passed: row.status === 'passed' })),
    reused,
  }
}

/** Import an authored module, then judge only its two public exports. */
export async function judgeModule(task: Task, url: string): Promise<Verdict> {
  let module: Record<string, unknown>
  try {
    module = await import(url)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      task: task.id,
      passed: false,
      stage: 'load',
      reasons: [{ code: 'eval.load', detail: detail.slice(0, 500) }],
      cases: [],
      reused: null,
    }
  }
  return judge(task, module.default, (module.options ?? {}) as CompileOptions)
}
