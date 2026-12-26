import { createHash } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { agents, type Agent, type Settings } from './agents.js'
import type { Verdict } from './judge.js'
import { formatSummary, inspect, schedule, summarize, type RunRecord } from './report.js'
import { instructions, selectTasks, tasks as allTasks, type Task } from './tasks.js'
import {
  closeDesk,
  closeLab,
  environment,
  openDesk,
  openLab,
  runSandboxed,
  sandboxProfile,
  type Desk,
  type Lab,
  type Overlay,
} from './workspace.js'

const repo = resolve(import.meta.dirname, '../..')

/** The lookup itself, and the one page that tells an agent it exists. */
const lookup = {
  // Its tests name the recorded searches and their answers, so they stay out.
  copies: [
    'packages/capability/package.json',
    'packages/capability/tsconfig.json',
    'packages/capability/src',
    'packages/cli/src/api.ts',
    'packages/cli/src/functions.ts',
  ],
  patches: [
    'AGENTS.md',
    'package.json',
    'packages/cli/src/cli.ts',
    'packages/cli/src/index.ts',
    'packages/cli/src/node.ts',
    'packages/cli/src/protocol.ts',
  ],
}
/** What the agent is given besides the repository. The prompt never changes:
 * an agent learns about the lookup from the repository, as any newcomer would. */
export const conditions: Record<string, { description: string; overlay?: Omit<Overlay, 'against'> }> = {
  A: { description: '현재 저장소' },
  B: { description: 'A + 시그니처와 기존 설명 조회', overlay: { ...lookup, examples: false } },
  C: {
    description: 'B + 사용 예제와 보강한 설명',
    overlay: {
      ...lookup,
      patches: [...lookup.patches, 'packages/engine/src'],
      examples: true,
    },
  },
}

export type Evaluation = {
  agent: Agent
  /** Executable to use instead of the one found on PATH. */
  binary?: string
  settings: Settings
  condition: string
  tasks: readonly Task[]
  repeats: number
  seed: number
  revision: string
  /** Overlaid lines are those added since this revision. */
  against?: string
  timeoutSeconds: number
  /** Limit for judging one solution, whose rules may never settle. */
  judgeSeconds?: number
  output: string
  /** Reuse an open workspace. Its owner closes it. */
  lab?: Lab
  log?: (line: string) => void
}

async function judgeSolution(lab: Lab, task: Task, source: string, seconds: number): Promise<Verdict> {
  // Same depth as the agent's solution folder, so relative imports still work.
  const folder = mkdtempSync(join(lab.judge, 'solution-'))
  const tmp = mkdtempSync(join(lab.root, 'judging-'))
  const solution = join(folder, 'game.ts')
  const output = join(tmp, 'verdict.json')
  copyFileSync(source, solution)
  const result = await runSandboxed(
    sandboxProfile(lab.repo, { reads: [lab.judge], writes: [tmp] }),
    {
      file: process.execPath,
      args: ['--import', 'tsx', 'evals/capability/judge-main.ts', task.id, solution, output],
      cwd: lab.judge,
      env: environment({ home: tmp, tmp }),
    },
    seconds,
  )
  if (!result.timedOut && existsSync(output)) return JSON.parse(readFileSync(output, 'utf8'))
  return failed(task, result.timedOut ? 'eval.timeout' : 'eval.crashed', result.stderr.slice(-500))
}
const failed = (task: Task, code: string, detail?: string): Verdict => ({
  task: task.id,
  passed: false,
  stage: 'load',
  reasons: [{ code, ...(detail && { detail }) }],
  cases: [],
  reused: null,
})

/** Reject links, so a solution cannot point the runner at another file. */
const isFile = (path: string) => !!lstatSync(path, { throwIfNoEntry: false })?.isFile()

function access(lab: Lab, agent: Agent, desk: Desk, file: string) {
  const env = { ...environment(desk, agent.env), ...agent.prepare?.(desk) }
  const profile = sandboxProfile(lab.repo, {
    reads: agent.reads?.(file),
    writes: [desk.root],
    network: true,
  })
  return { env, profile }
}

async function attempt(
  lab: Lab,
  evaluation: Evaluation,
  file: string,
  task: Task,
  repeat: number,
  folder: string,
) {
  const { agent, settings, timeoutSeconds, judgeSeconds = 120 } = evaluation
  const id = `${task.id}-${repeat}`
  const prompt = instructions(task)
  const desk = openDesk(lab)
  try {
    const { env, profile } = access(lab, agent, desk, file)
    const args = agent.args(settings, desk)
    const command = { file, args, cwd: desk.repo, env, input: prompt }
    const result = await runSandboxed(profile, command, timeoutSeconds)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'prompt.md'), prompt)
    writeFileSync(join(folder, 'transcript.jsonl'), result.stdout)
    writeFileSync(join(folder, 'stderr.txt'), result.stderr)
    const activity = agent.read(result.stdout)
    const solution = join(desk.repo, 'solution/game.ts')
    const authored = isFile(solution)
    if (authored) copyFileSync(solution, join(folder, 'game.ts'))
    const verdict = authored
      ? await judgeSolution(lab, task, join(folder, 'game.ts'), judgeSeconds)
      : failed(task, 'eval.missingSolution')
    // Repository settings are the agent's by now, so git runs inside too.
    const status = await runSandboxed(
      profile,
      { file: '/usr/bin/git', args: ['status', '--porcelain', '-uall'], cwd: desk.repo, env },
      60,
    )
    const error = activity.error ?? (result.code === 0 ? null : 'exit ' + result.code)
    const state = result.timedOut ? 'timeout' : error ? 'agentError' : 'finished'
    const record: RunRecord = {
      id,
      task: task.id,
      repeat,
      status: state,
      success: state === 'finished' && verdict.passed,
      verdict,
      ms: result.ms,
      tokens: activity.tokens,
      costUsd: activity.costUsd,
      model: activity.model,
      ...inspect(activity, (path) => existsSync(join(lab.base, path))),
      changed: status.stdout
        .split('\n')
        .map((line) => line.slice(3))
        .filter((path) => path && path !== 'solution/game.ts'),
      error: state === 'finished' ? null : error,
    }
    return record
  } finally {
    await closeDesk(desk)
  }
}

/** Before spending anything, confirm the sign-in from inside the sandbox and
 * learn which release runs. Two installed releases may accept other models. */
export async function preflight(lab: Lab, agent: Agent, file = agent.file()) {
  const desk = openDesk(lab)
  try {
    const { env, profile } = access(lab, agent, desk, file)
    const ask = (args: string[]) => runSandboxed(profile, { file, args, cwd: desk.repo, env }, 60)
    const version = await ask(['--version'])
    if (version.code !== 0) throw Error(`${file} does not start\n${version.stderr.slice(-500)}`)
    const signedIn = agent.check ? await ask(agent.check) : version
    if (signedIn.code !== 0)
      throw Error(
        `${agent.id} is not signed in inside the sandbox (exit ${signedIn.code})\n${signedIn.stderr.slice(-500)}`,
      )
    return version.stdout.trim()
  } finally {
    await closeDesk(desk)
  }
}

const hash = (names: string[]) =>
  names
    .reduce(
      (sum, name) => sum.update(readFileSync(join(import.meta.dirname, name))),
      createHash('sha256'),
    )
    .digest('hex')

export async function evaluate(evaluation: Evaluation) {
  const { agent, settings, condition, tasks, repeats, seed, revision, timeoutSeconds, output } =
    evaluation
  const log = evaluation.log ?? (() => {})
  if (!Object.hasOwn(conditions, condition)) throw Error('Condition is not available yet: ' + condition)
  if (existsSync(output)) throw Error('Results already exist: ' + output)
  const order = schedule(tasks, repeats, seed)
  const { overlay } = conditions[condition]
  if (!evaluation.lab) log('작업 공간을 준비합니다.')
  const lab =
    evaluation.lab ??
    openLab(repo, revision, overlay && { ...overlay, against: evaluation.against ?? 'HEAD' })
  const interrupted = () => process.exit(130)
  const cleanup = () => {
    if (!evaluation.lab) closeLab(lab)
  }
  process.once('exit', cleanup)
  process.once('SIGINT', interrupted)
  const records: RunRecord[] = []
  let stopped: string | null = null
  try {
    const file = realpathSync(evaluation.binary ?? agent.file())
    const release = await preflight(lab, agent, file)
    log(release)
    mkdirSync(output, { recursive: true })
    const header = {
      version: 1,
      agent: agent.id,
      release,
      file,
      settings,
      condition,
      commit: lab.commit,
      overlay: lab.overlay,
      tasks: hash(['tasks.ts', 'judge.ts']),
      seed,
      repeats,
      timeoutSeconds,
      node: process.version,
      order: order.map(({ task, repeat }) => `${task.id}-${repeat}`),
    }
    const save = () =>
      writeFileSync(
        join(output, 'run.json'),
        JSON.stringify({ ...header, stopped, completed: records.length }, null, 2),
      )
    save()
    let failures = 0
    for (const { task, repeat } of order) {
      const record = await attempt(
        lab,
        evaluation,
        file,
        task,
        repeat,
        join(output, `${task.id}-${repeat}`),
      )
      records.push(record)
      appendFileSync(join(output, 'results.jsonl'), JSON.stringify(record) + '\n')
      save()
      const why = record.success ? '' : ` ${record.error ?? record.verdict.reasons[0]?.code ?? ''}`
      log(
        `${records.length}/${order.length} ${record.id} ${record.success ? '성공' : record.status}${why}`,
      )
      failures = record.status === 'agentError' ? failures + 1 : 0
      // An outage or a usage limit would only burn the remaining runs.
      if (failures === 3) {
        stopped = 'agentErrors'
        break
      }
    }
    save()
    const summary = summarize(records)
    writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2))
    writeFileSync(join(output, 'summary.md'), formatSummary(summary))
    return { records, summary, stopped }
  } finally {
    process.off('exit', cleanup)
    process.off('SIGINT', interrupted)
    cleanup()
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      agent: { type: 'string' },
      binary: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      condition: { type: 'string', default: 'A' },
      tasks: { type: 'string', default: allTasks.map((task) => task.id).join(',') },
      repeats: { type: 'string', default: '3' },
      seed: { type: 'string', default: '1' },
      commit: { type: 'string', default: 'HEAD' },
      against: { type: 'string', default: 'HEAD' },
      timeout: { type: 'string', default: '1200' },
      'budget-usd': { type: 'string', default: '5' },
      output: { type: 'string' },
      'allow-ai': { type: 'boolean', default: false },
    },
  })
  const agent = values.agent ? agents[values.agent] : undefined
  if (!agent || !values.model)
    throw Error(`Pass --agent ${Object.keys(agents).join('|')} and --model <id>`)
  const count = (name: 'repeats' | 'seed' | 'timeout' | 'budget-usd') => {
    const value = Number(values[name])
    if (!(value > 0)) throw Error(`--${name} must be a positive number`)
    return value
  }
  const tasks = selectTasks(values.tasks.split(','))
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const evaluation: Evaluation = {
    agent,
    binary: values.binary,
    settings: { model: values.model, effort: values.effort, budgetUsd: count('budget-usd') },
    condition: values.condition,
    tasks,
    repeats: count('repeats'),
    seed: count('seed'),
    revision: values.commit,
    against: values.against,
    timeoutSeconds: count('timeout'),
    output: resolve(values.output ?? join(repo, 'artifacts/capability-eval', stamp)),
    log: (line) => console.log(line),
  }
  const runs = tasks.length * evaluation.repeats
  console.log(
    `${agent.id} ${values.model} · 조건 ${values.condition} · ${tasks.length}개 과제 × ${evaluation.repeats}회 = ${runs}회 · 실행당 최대 ${evaluation.timeoutSeconds}초`,
  )
  console.log(
    agent.id === 'claude'
      ? `실행당 최대 $${evaluation.settings.budgetUsd}, 전체 최대 $${evaluation.settings.budgetUsd * runs}`
      : '이 도구에는 비용 한도 옵션이 없어 시간으로만 제한합니다.',
  )
  if (agent.paid && !values['allow-ai']) {
    console.log('AI를 실행하지 않았습니다. 실제로 실행하려면 --allow-ai를 붙이세요.')
    return
  }
  const { summary, stopped } = await evaluate(evaluation)
  console.log(formatSummary(summary))
  if (stopped) console.log('실행 오류가 세 번 이어져 중단했습니다.')
  console.log(evaluation.output)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
