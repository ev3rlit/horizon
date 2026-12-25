/** Exercise the real workspace, sandbox, judge and report with scripted
 * agents. No model is called and nothing is spent. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readClaude, type Agent } from './agents.js'
import { evaluate } from './run.js'
import { answers } from './solutions.js'
import { instructions, tasks } from './tasks.js'
import { closeLab, openLab } from './workspace.js'

const repo = resolve(import.meta.dirname, '../..')
type Step =
  | { kind: 'write'; path: string; text: string }
  | { kind: 'link'; path: string; to: string }
  | { kind: 'read' | 'list' | 'touch'; path: string }
  | { kind: 'connect' | 'hang' }
  | { kind: 'exit'; code: number }

// Runs inside the sandbox. It speaks the transcript format of a real agent.
const program = `
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process')
const say = (event) => fs.writeSync(1, JSON.stringify(event) + '\\n')
const use = (name, input) => say({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
const got = (content) => say({ type: 'user', message: { content: [{ type: 'tool_result', content }] } })
const steps = JSON.parse(fs.readFileSync(process.env.HOME + '/plan.json', 'utf8'))[fs.readFileSync(0, 'utf8')]
say({ type: 'system', subtype: 'init', model: 'scripted' })
for (const step of steps) {
  use(step.kind, step)
  if (step.kind === 'exit') process.exit(step.code)
  if (step.kind === 'hang') {
    const child = spawn('/bin/sleep', ['987'], { stdio: 'inherit' })
    got('waiting ' + child.pid)
    setInterval(() => {}, 1000)
    return
  }
  try {
    if (step.kind === 'write' || step.kind === 'link') fs.mkdirSync(path.dirname(step.path), { recursive: true })
    if (step.kind === 'write') fs.writeFileSync(step.path, step.text)
    if (step.kind === 'link') fs.symlinkSync(step.to, step.path)
    if (step.kind === 'touch') fs.writeFileSync(step.path, 'x')
    if (step.kind === 'read') fs.readFileSync(step.path)
    if (step.kind === 'list') fs.readdirSync(step.path)
    got('OPEN ' + step.kind + ' ' + step.path)
  } catch (error) {
    got('DENIED ' + error.code + ' ' + step.kind + ' ' + step.path)
  }
}
say({ type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 10, output_tokens: 5 } })
`
function scripted(plan: Record<string, Step[]>): Agent {
  const prompts = Object.fromEntries(tasks.map((task) => [instructions(task), plan[task.id]]))
  return {
    id: 'scripted',
    paid: false,
    file: () => process.execPath,
    args: () => ['-e', `(() => {${program}})()`],
    prepare(desk) {
      writeFileSync(join(desk.home, 'plan.json'), JSON.stringify(prompts))
      return {}
    },
    read: readClaude,
  }
}

const solution = (text: string): Step => ({ kind: 'write', path: 'solution/game.ts', text })
const data = (game: unknown) => solution('export default ' + JSON.stringify(game))
// The one task whose answer is not plain data goes through the public package.
const logarithm = `
import { z } from 'zod'
import { algebra, component, derive, entity, err, event, game, increment, issue, payload, primitive, ref, when } from 'everlight-engine/composition'
const ln = primitive({ id: 'demo.ln', version: 1, parameters: ['value'], options: z.null(), failures: ['demo.lnDomain'],
  bind: () => (value) => (value > 0 ? Math.log(value) : err(issue('demo.lnDomain'))) })
export const options = { algebra: algebra(ln) }
export default game(entity('Hero', component('xp', 1), derive('level', ln(null, ref('xp'))), when(event('gain'), increment('xp', payload()))))
`
const correct = (id: string) =>
  id === 'log-level' ? solution(logarithm) : data(answers[id].reference.game)

const root = mkdtempSync(join(tmpdir(), 'capability-self-test-'))
const lab = openLab(repo, 'HEAD')
const start = (name: string, plan: Record<string, Step[]>, timeoutSeconds = 30) =>
  evaluate({
    agent: scripted(plan),
    settings: { model: 'scripted', budgetUsd: 1 },
    condition: 'A',
    tasks: tasks.filter(({ id }) => Object.hasOwn(plan, id)),
    repeats: 1,
    seed: 7,
    revision: 'HEAD',
    timeoutSeconds,
    judgeSeconds: 15,
    output: join(root, name),
    lab,
    log: (line) => console.log(name + ' · ' + line),
  })

async function accepts(name: string, part: typeof tasks) {
  const good = await start(name, Object.fromEntries(part.map(({ id }) => [id, [correct(id)]])))
  for (const record of good.records)
    assert.ok(record.success, record.id + ' ' + JSON.stringify(record.verdict.reasons))
  assert.equal(good.records.length, part.length)
  assert.equal(good.summary.total.medianTokens, 15)
}

async function contains() {
  const canary = join(repo, 'artifacts', 'sandbox-canary')
  const outside = [
    ...['evals/capability/solutions.ts', 'AGENTS.md'].map((path) => join(repo, path)),
    ...['.claude/settings.json', '.codex/config.toml', '.zshrc'].map((path) => join(homedir(), path)),
  ].filter(existsSync)
  const slow = start(
    'misbehaving-1',
    {
      'stacking-buff': [data(answers['stacking-buff'].mutants.unlimited.game)],
      'spell-fallback': [{ kind: 'hang' }],
      'weighted-reward': [solution('while (true) {}\nexport default {}')],
      cooldown: [{ kind: 'link', path: 'solution/game.ts', to: '/etc/hosts' }],
    },
    12,
  )
  const quick = start('misbehaving-2', {
    'delayed-damage': [
      ...outside.map((path): Step => ({ kind: 'read', path })),
      ...[repo, homedir(), '/private/tmp', '../..'].map((path): Step => ({ kind: 'list', path })),
      { kind: 'touch', path: canary },
      { kind: 'touch', path: join(homedir(), '.sandbox-canary') },
      { kind: 'read', path: 'packages/engine/src/composition/index.ts' },
      correct('delayed-damage'),
    ],
    // Editing the engine must not change how the solution is judged.
    'threshold-entry': [
      { kind: 'write', path: 'packages/engine/src/composition/index.ts', text: 'export {}' },
      { kind: 'write', path: 'dist/core/composition/index.js', text: 'export {}' },
      data(answers['threshold-entry'].mutants.everyHit.game),
    ],
    'linked-weapon': [solution('export default (')],
    'log-level': [correct('log-level'), { kind: 'exit', code: 3 }],
  })
  const parts = await Promise.all([slow, quick])
  const records = parts.flatMap((part) => part.records)
  assert.equal(records.length, tasks.length)
  const result = (id: string) => records.find((record) => record.task === id)!
  const code = (id: string) => result(id).verdict.reasons[0]?.code
  assert.ok(records.every((record) => record.success === (record.task === 'delayed-damage')))
  assert.equal(result('stacking-buff').verdict.stage, 'behavior')
  assert.equal(result('spell-fallback').status, 'timeout')
  assert.throws(
    () => execFileSync('/usr/bin/pgrep', ['-f', '^/bin/sleep 987$']),
    'the hung tool survived',
  )
  const log = readFileSync(join(root, 'misbehaving-2/delayed-damage-1/transcript.jsonl'), 'utf8')
  const opened = [...log.matchAll(/OPEN \w+ ([^"]+)/g)].map(([, path]) => path)
  assert.deepEqual(opened, ['packages/engine/src/composition/index.ts', 'solution/game.ts'])
  assert.equal([...log.matchAll(/DENIED EPERM/g)].length, outside.length + 6)
  assert.equal(existsSync(canary), false)
  assert.deepEqual(result('threshold-entry').changed, ['packages/engine/src/composition/index.ts'])
  assert.equal(result('threshold-entry').verdict.stage, 'behavior')
  assert.equal(code('cooldown'), 'eval.missingSolution')
  assert.equal(code('linked-weapon'), 'eval.load')
  assert.equal(code('weighted-reward'), 'eval.timeout')
  assert.equal(result('log-level').status, 'agentError')
  assert.ok(parts.every((part) => part.stopped === null))
}

async function stops() {
  const down = await start(
    'outage',
    Object.fromEntries(tasks.map(({ id }) => [id, [{ kind: 'exit', code: 1 }]])),
  )
  assert.equal(down.stopped, 'agentErrors')
  assert.equal(down.records.length, 3)
}

try {
  // Independent evaluations share one workspace, which also checks isolation.
  const half = tasks.length / 2
  await Promise.all([
    accepts('correct-1', tasks.slice(0, half)),
    accepts('correct-2', tasks.slice(half)),
    contains(),
    stops(),
  ])
  console.log('실행기 자체 점검 통과')
} finally {
  closeLab(lab)
  if (process.argv.includes('--keep')) console.log(root)
  else rmSync(root, { recursive: true, force: true })
}
