import test from 'node:test'
import assert from 'node:assert/strict'
import { agents, readClaude, readCodex } from '../evals/capability/agents.js'
import { judge } from '../evals/capability/judge.js'
import { inspect, schedule, summarize, type RunRecord } from '../evals/capability/report.js'
import { answers } from '../evals/capability/solutions.js'
import { instructions, selectTasks, tasks } from '../evals/capability/tasks.js'
import * as composition from '../packages/engine/src/composition/index.js'

test('every evaluation task has a unique id and tested answers', () => {
  assert.equal(new Set(tasks.map((task) => task.id)).size, tasks.length)
  assert.deepEqual(Object.keys(answers).sort(), tasks.map((task) => task.id).sort())
  assert.throws(() => selectTasks(['absent']), /Unknown task absent/)
})

for (const task of tasks) {
  const { reference, alternatives, mutants } = answers[task.id]
  test(task.id + ' accepts every correct composition', () => {
    for (const [name, solution] of Object.entries({ reference, ...alternatives })) {
      const verdict = judge(task, solution.game, solution.options)
      assert.deepEqual(verdict.reasons, [], name)
      assert.equal(verdict.passed, true, name)
      assert.equal(verdict.cases.length, task.cases.length)
      assert.equal(verdict.reused, solution.reused ?? null, name)
    }
  })
  test(task.id + ' rejects plausible mistakes', () => {
    for (const [name, mutant] of Object.entries(mutants)) {
      const verdict = judge(task, mutant.game, mutant.options)
      assert.equal(verdict.passed, false, name)
      assert.equal(verdict.stage, mutant.stage, name + ' ' + JSON.stringify(verdict.reasons))
      assert.ok(verdict.reasons.length, name)
      if (mutant.case)
        assert.ok(
          verdict.reasons.some((reason) => reason.case === mutant.case),
          name + ' ' + JSON.stringify(verdict.reasons),
        )
    }
  })
}

test('a fixed reward pattern is rejected only for lacking randomness', () => {
  const [task] = selectTasks(['weighted-reward'])
  const verdict = judge(task, answers[task.id].mutants.patterned.game)
  assert.deepEqual(
    verdict.reasons.map((reason) => reason.code),
    ['eval.notRandom'],
  )
})

test('prompts state the contract without naming engine functions', () => {
  // The entry point is part of the contract, and solution/game.ts is a path.
  const allowed = new Set(['compileGame', 'game'])
  const names = Object.entries(composition).flatMap(([name, value]) =>
    typeof value === 'function' && !allowed.has(name) ? [name] : [],
  )
  for (const task of tasks) {
    const words = new Set(instructions(task).match(/[A-Za-z]\w*/g))
    assert.deepEqual(
      names.filter((name) => words.has(name)),
      [],
      task.id,
    )
    assert.ok(!instructions(task).includes(task.ability))
  }
})

const lines = (...events: unknown[]) =>
  ['noise', ...events.map((event) => JSON.stringify(event))].join('\n')

test('claude transcripts report usage, calls and failures', () => {
  const activity = readClaude(
    lines(
      { type: 'system', subtype: 'init', model: 'm' },
      {
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/x/horizon/AGENTS.md' } }],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', content: 'boosts is not a function' }] },
      },
      {
        type: 'result',
        subtype: 'success',
        total_cost_usd: 0.5,
        usage: {
          input_tokens: 1,
          cache_creation_input_tokens: 2,
          cache_read_input_tokens: 30,
          output_tokens: 4,
        },
      },
    ),
  )
  assert.deepEqual(activity.tokens, { input: 3, cached: 30, output: 4 })
  assert.equal(activity.costUsd, 0.5)
  assert.equal(activity.error, null)
  const found = inspect(activity, (path) => path === 'AGENTS.md')
  assert.deepEqual(found, { toolCalls: 1, files: ['AGENTS.md'], missingApis: ['boosts'], network: [] })
  assert.equal(
    readClaude(lines({ type: 'result', subtype: 'error_max_budget_usd', is_error: true })).error,
    'error_max_budget_usd',
  )
})

test('codex transcripts separate cached input and flag network commands', () => {
  const activity = readCodex(
    lines(
      { type: 'item.completed', item: { type: 'reasoning', text: 'x' } },
      { type: 'item.completed', item: { type: 'tool_call', tool: 'exec' } },
      {
        type: 'item.completed',
        item: {
          type: 'command_execution',
          command: 'curl https://example.com && cat ./packages/engine/src/result.ts src/absent.ts',
          aggregated_output:
            "does not provide an export named 'boosts' does not provide an export named 'default'",
        },
      },
      { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 7, output_tokens: 2 } },
    ),
  )
  assert.deepEqual(activity.tokens, { input: 3, cached: 7, output: 2 })
  const found = inspect(activity, (path) => path === 'packages/engine/src/result.ts')
  assert.equal(found.toolCalls, 1)
  assert.deepEqual(found.files, ['packages/engine/src/result.ts'])
  assert.deepEqual(found.missingApis, ['boosts'])
  assert.equal(found.network.length, 1)
  assert.equal(readCodex(lines({ type: 'turn.failed', error: { message: 'limit' } })).error, 'limit')
})

test('the schedule is repeatable and every block covers all tasks', () => {
  const order = schedule(tasks, 3, 5)
  assert.deepEqual(order, schedule(tasks, 3, 5))
  assert.notDeepEqual(order, schedule(tasks, 3, 6))
  for (let block = 0; block < 3; block++) {
    const part = order.slice(block * tasks.length, (block + 1) * tasks.length)
    assert.equal(new Set(part.map(({ task }) => task.id)).size, tasks.length)
    assert.ok(part.every(({ repeat }) => repeat === block + 1))
  }
})

test('the summary counts failed runs and keeps them out of the medians', () => {
  const record = (rest: Partial<RunRecord>): RunRecord => ({
    id: 'x',
    task: 'x',
    repeat: 1,
    status: 'finished',
    success: true,
    verdict: { task: 'x', passed: true, reasons: [], cases: [], reused: true },
    ms: 1000,
    tokens: { input: 1, cached: 1, output: 1 },
    costUsd: 1,
    model: null,
    toolCalls: 1,
    files: [],
    missingApis: [],
    network: [],
    changed: [],
    error: null,
    ...rest,
  })
  const { total, costUsd } = summarize([
    record({}),
    record({ success: false, tokens: { input: 7, cached: 0, output: 0 } }),
    record({
      success: false,
      status: 'timeout',
      costUsd: null,
      tokens: { input: 0, cached: 0, output: 0 },
    }),
    record({ success: false, status: 'agentError' }),
  ])
  assert.deepEqual([total.runs, total.successes, total.timeouts, total.agentErrors], [4, 1, 1, 1])
  assert.equal(total.medianTokens, 5)
  assert.equal(costUsd, 3)
  assert.deepEqual(total.reused, { successes: 1, reused: 1 })
})

test('real agents are marked as paid', () => {
  assert.ok(Object.values(agents).every((agent) => agent.paid && agent.check))
})
