import type { Activity, Tokens } from './agents.js'
import type { Verdict } from './judge.js'

export type Status = 'finished' | 'timeout' | 'agentError'
export type RunRecord = {
  id: string
  task: string
  repeat: number
  status: Status
  /** Finished in time and passed every hidden case. */
  success: boolean
  verdict: Verdict
  ms: number
  tokens: Tokens
  costUsd: number | null
  model: string | null
  toolCalls: number
  /** Repository files named in tool inputs. A lower bound of what was read. */
  files: string[]
  /** Names the agent tried that the engine does not have. */
  missingApis: string[]
  /** Commands that look like network access and need a manual check. */
  network: string[]
  /** Files the agent changed besides the solution. They are not judged. */
  changed: string[]
  error: string | null
}

const unique = (items: string[]) => [...new Set(items)].sort()
const missing = [
  // A missing default export is a mistake in the agent's own file.
  /does not provide an export named '(?!default')([\w$]+)'/g,
  /has no exported member (?:named )?'([\w$]+)'/g,
  /\b([\w$]+) is not a function/g,
]
const remote =
  /\b(curl|wget|npm (?:view|info|install|i|pack|search)|npx --yes|git (?:clone|fetch)|gh (?:api|search|repo))\b|https?:\/\/(?!localhost|127\.0\.0\.1)/

export function inspect(activity: Activity, exists: (path: string) => boolean) {
  const inputs = activity.calls.map((call) => call.input)
  const paths = inputs.flatMap(
    (input) => input.match(/[\w@./-]+\.(?:tsx?|mts|mjs|js|json|md|ya?ml)\b/g) ?? [],
  )
  return {
    toolCalls: activity.calls.length,
    files: unique(paths.map((path) => path.replace(/^.*\/horizon\//, '').replace(/^\.\//, ''))).filter(
      exists,
    ),
    missingApis: unique(
      activity.outputs.flatMap((output) =>
        missing.flatMap((re) => [...output.matchAll(re)].map(([, name]) => name)),
      ),
    ),
    network: activity.calls
      .filter(({ tool, input }) => !/write|edit|file_change/i.test(tool) && remote.test(input))
      .map(({ input }) => input.slice(0, 300)),
  }
}

/** Repeats form blocks, and every block shuffles all tasks. A drift during the
 * evaluation then affects tasks evenly. The seed makes the order repeatable. */
export function schedule<T>(tasks: readonly T[], repeats: number, seed: number) {
  let state = seed >>> 0
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  return Array.from({ length: repeats }, (_, repeat) => {
    const block = tasks.map((task) => ({ task, repeat: repeat + 1 }))
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[block[i], block[j]] = [block[j], block[i]]
    }
    return block
  }).flat()
}

function median(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
function digest(records: readonly RunRecord[]) {
  const counted = records.filter((record) => record.verdict.reused !== null && record.success)
  return {
    runs: records.length,
    successes: records.filter((record) => record.success).length,
    timeouts: records.filter((record) => record.status === 'timeout').length,
    agentErrors: records.filter((record) => record.status === 'agentError').length,
    // A killed run may not report usage, so medians cover finished runs only.
    ...(() => {
      const done = records.filter((record) => record.status === 'finished')
      const of = (pick: (record: RunRecord) => number) => median(done.map(pick))
      return {
        medianTokens: of(({ tokens }) => tokens.input + tokens.cached + tokens.output),
        medianOutputTokens: of(({ tokens }) => tokens.output),
        medianToolCalls: of((record) => record.toolCalls),
        medianFiles: of((record) => record.files.length),
        medianSeconds: of((record) => record.ms / 1000),
      }
    })(),
    missingApiRuns: records.filter((record) => record.missingApis.length).length,
    networkRuns: records.filter((record) => record.network.length).length,
    reused: { successes: counted.length, reused: counted.filter((r) => r.verdict.reused).length },
  }
}
export function summarize(records: readonly RunRecord[]) {
  const costs = records.flatMap((record) => record.costUsd ?? [])
  return {
    total: digest(records),
    costUsd: costs.length ? costs.reduce((sum, cost) => sum + cost, 0) : null,
    tasks: Object.fromEntries(
      unique(records.map((record) => record.task)).map((task) => [
        task,
        digest(records.filter((record) => record.task === task)),
      ]),
    ),
  }
}

export function formatSummary(summary: ReturnType<typeof summarize>) {
  const show = (value: number | null) => (value === null ? '—' : String(Math.round(value * 10) / 10))
  const row = (name: string, item: ReturnType<typeof digest>) =>
    `| ${[
      name,
      item.successes + '/' + item.runs,
      item.timeouts,
      item.agentErrors,
      show(item.medianTokens),
      show(item.medianToolCalls),
      show(item.medianFiles),
      show(item.medianSeconds),
      item.missingApiRuns,
      item.reused.successes ? item.reused.reused + '/' + item.reused.successes : '—',
    ].join(' | ')} |`
  return [
    '| 과제 | 성공 | 시간 초과 | 실행 오류 | 토큰 | 도구 호출 | 파일 | 초 | 없는 API를 쓴 실행 | 기존 기능 재사용 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...Object.entries(summary.tasks).map(([name, item]) => row(name, item)),
    row('전체', summary.total),
    '',
    '토큰, 도구 호출, 파일, 초는 끝까지 실행된 것의 중앙값이다.',
    '',
  ].join('\n')
}
