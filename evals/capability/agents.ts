import { homedir } from 'node:os'
import { existsSync, symlinkSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveBinary, type Desk } from './workspace.js'

export type Settings = { model: string; effort?: string; budgetUsd: number }
export type Tokens = { input: number; cached: number; output: number }
export type Activity = {
  tokens: Tokens
  costUsd: number | null
  /** The model the agent says it used, which may differ from the request. */
  model: string | null
  /** Tool inputs in call order: shell commands, paths and search patterns. */
  calls: { tool: string; input: string }[]
  outputs: string[]
  error: string | null
}
export type Agent = {
  id: string
  /** Real agents spend money and must be allowed explicitly. */
  paid: boolean
  /** Default executable. `--binary` replaces it when several are installed. */
  file(): string
  args(settings: Settings, desk: Desk): string[]
  /** Exits with zero when signed in. Never calls a model. */
  check?: string[]
  env?: readonly string[]
  /** Extra readable paths for the chosen executable. */
  reads?(file: string): string[]
  prepare?(desk: Desk): Record<string, string>
  read(transcript: string): Activity
}

type Data = Record<string, any>
export function events(transcript: string): Data[] {
  return transcript.split('\n').flatMap((line) => {
    try {
      const value = JSON.parse(line)
      return value && typeof value === 'object' ? [value] : []
    } catch {
      return []
    }
  })
}
const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value ?? ''))
const idle = (): Activity => ({
  tokens: { input: 0, cached: 0, output: 0 },
  costUsd: null,
  model: null,
  calls: [],
  outputs: [],
  error: null,
})

/** `claude -p --output-format stream-json`. Totals come from the final result
 * event. A run killed early has none, so its tokens stay at zero. */
export function readClaude(transcript: string): Activity {
  const activity = idle()
  for (const event of events(transcript)) {
    if (event.type === 'system' && event.subtype === 'init') activity.model = event.model ?? null
    const content = Array.isArray(event.message?.content) ? event.message.content : []
    for (const part of content) {
      if (part.type === 'tool_use') activity.calls.push({ tool: part.name, input: text(part.input) })
      if (part.type === 'tool_result') activity.outputs.push(text(part.content))
    }
    if (event.type !== 'result') continue
    const usage = event.usage ?? {}
    activity.tokens = {
      input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      cached: usage.cache_read_input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
    }
    activity.costUsd = event.total_cost_usd ?? null
    if (event.is_error || event.subtype !== 'success') activity.error = event.subtype ?? 'error'
  }
  return activity
}

/** `codex exec --json`. Usage arrives per turn and includes cached input. */
export function readCodex(transcript: string): Activity {
  const activity = idle()
  for (const event of events(transcript)) {
    const item = event.type === 'item.completed' ? event.item : undefined
    // Newer releases wrap each command in an exec call and report both.
    if (item?.type === 'tool_call' && item.tool === 'exec') continue
    if (item && !['agent_message', 'reasoning', 'error', 'todo_list'].includes(item.type)) {
      activity.calls.push({ tool: item.type, input: text(item.command ?? item.changes ?? item) })
      if (item.aggregated_output) activity.outputs.push(text(item.aggregated_output))
    }
    if (event.type === 'turn.completed') {
      const { input_tokens = 0, cached_input_tokens = 0, output_tokens = 0 } = event.usage ?? {}
      activity.tokens.input += input_tokens - cached_input_tokens
      activity.tokens.cached += cached_input_tokens
      activity.tokens.output += output_tokens
    }
    if (event.type === 'turn.failed' || event.type === 'error')
      activity.error = text(event.error?.message ?? event.message ?? event.type)
  }
  return activity
}

export const agents: Record<string, Agent> = {
  claude: {
    id: 'claude',
    paid: true,
    file: () => resolveBinary('claude'),
    reads: (file) => [file],
    check: ['auth', 'status'],
    env: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
    prepare: (desk) => ({ CLAUDE_CODE_TMPDIR: desk.tmp, DISABLE_AUTOUPDATER: '1' }),
    args: ({ model, effort, budgetUsd }) => [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      model,
      ...(effort ? ['--effort', effort] : []),
      '--max-budget-usd',
      String(budgetUsd),
      '--no-session-persistence',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--disallowedTools',
      'WebSearch,WebFetch',
      // The outer sandbox is the boundary. A nested one cannot start.
      '--dangerously-skip-permissions',
    ],
    read: readClaude,
  },
  codex: {
    id: 'codex',
    paid: true,
    file: () => resolveBinary('codex'),
    reads: (file) => [dirname(dirname(file)), join(homedir(), '.codex/auth.json')].filter(existsSync),
    check: ['login', 'status'],
    env: ['CODEX_API_KEY'],
    // Reuse the sign-in only. Settings, rules and history stay out of reach.
    prepare: (desk) => {
      const home = join(desk.home, '.codex')
      const auth = join(homedir(), '.codex/auth.json')
      mkdirSync(home, { recursive: true })
      if (existsSync(auth) && !existsSync(join(home, 'auth.json')))
        symlinkSync(auth, join(home, 'auth.json'))
      return { CODEX_HOME: home }
    },
    args: ({ model, effort }) => [
      'exec',
      '--json',
      '--ephemeral',
      '--ignore-user-config',
      // Plugins and apps sync from the account, not from the user's settings.
      '--disable',
      'plugins',
      '--disable',
      'apps',
      '--dangerously-bypass-approvals-and-sandbox',
      '-c',
      'web_search="disabled"',
      ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
      '-m',
      model,
      '-',
    ],
    read: readCodex,
  },
}
