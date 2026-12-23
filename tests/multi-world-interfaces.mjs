import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { parse, stringify } from 'yaml'
import { runtime, entity, world, component, clock, testing } from 'everlight-engine'
import { declarationReader } from 'everlight-engine/authoring'
import { standardSchemas } from 'everlight-engine/schemas'
import { standalone } from '../packages/editor/src/live-world/model.ts'

const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const input = 'examples/multi-world-runtime/room.runtime.json'
const program = 'examples/multi-world-runtime/room.requests.json'
const project = json(input)
const requests = json(program)
const typed = runtime.define(
  world.define('room', entity.define('player', component.position(0, 0, 0), component.health(100))),
  world.instance('A', 'room', clock.fixed(60), world.running()),
  world.instance('B', 'room', clock.fixed(30), world.paused()),
)
const plan = runtime.compile(typed)
assert.deepEqual(runtime.compile(project), plan)
const reader = declarationReader(runtime.compile)
assert.deepEqual(reader.yaml(stringify(project)), plan)
assert.deepEqual(reader.json(JSON.stringify(project)), plan)
const expected = runtime.simulate(plan, requests)
assert.equal(expected.frame.revision, 1)
assert.equal(expected.results[2].steps, 10)
assert.equal(expected.results[2].status, 'running')

function launch(args, input, status = 0) {
  const child = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    input,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30000,
  })
  assert.equal(
    child.status,
    status,
    String(child.error ?? '') + child.stderr + child.stdout.slice(0, 500),
  )
  assert.equal(child.stderr, '')
  return child.stdout
}
// The two spellings designate the same property. If a transport parses into
// an object before checking the tokens, the second edit silently wins.
const duplicate = JSON.stringify(project).replace(
  '"state":"paused"',
  '"state":"running","\\u0073tate":"paused"',
)
assert.notEqual(duplicate, JSON.stringify(project))
assert.throws(() => runtime.parse(duplicate), /중복 키 state/)
assert.throws(() => reader.json(duplicate), /중복 키 state/)
assert.throws(() => reader.yaml(stringify(project) + 'version: 2\n'), { code: 'DUPLICATE_KEY' })
assert.deepEqual(runtime.parse('\ufeff' + JSON.stringify(project)), plan.ir)
const syntax = JSON.parse(
  launch(
    ['artifacts/cli/dist/everlight.mjs', 'validate', 'runtime', '--file', '-', '--json'],
    duplicate,
    1,
  ),
)
assert.equal(syntax.error.code, 'input.syntax')
assert.match(syntax.error.cause.message, /중복 키 state/)
assert.equal(syntax.locations[0].match, 'syntax')
function cli(verb, kind, ...extra) {
  const result = JSON.parse(
    launch(['artifacts/cli/dist/everlight.mjs', verb, kind, ...extra, '--file', input, '--json']),
  )
  assert.ok(result.ok)
  return result.value
}
for (const kind of ['runtime', 'project']) {
  assert.equal(cli('validate', kind).hash, plan.hash)
  assert.deepEqual(cli('compile', kind), plan)
  assert.deepEqual(cli('run', kind), runtime.simulate(plan))
}
assert.deepEqual(cli('run', 'runtime', '--program', program), expected)
assert.deepEqual(cli('explain', 'runtime', 'player'), runtime.explain(plan, 'player'))
assert.deepEqual(cli('diff', 'runtime', '--against', input), { changes: [], truncated: false })
const suiteFile = 'examples/multi-world-runtime/damage.tests.yaml'
const suite = parse(readFileSync(suiteFile, 'utf8'))
const runSuite = (verb, file, stdin) =>
  JSON.parse(launch(['artifacts/cli/dist/everlight.mjs', verb, 'test', '--file', file, '--json'], stdin))
    .value
assert.deepEqual(runSuite('list', suiteFile), [{ id: 'damage', kind: 'runtime.test' }])
assert.deepEqual(runSuite('validate', suiteFile), { valid: true, tests: 1 })
const report = testing.runTests(suite)
assert.ok(report.passed)
assert.deepEqual(runSuite('run', suiteFile), report)
const operation = requests[0].operation
const access = runtime.analyze(project, operation)
assert.deepEqual(
  JSON.parse(
    launch(
      [
        'artifacts/cli/dist/everlight.mjs',
        'analyze',
        'runtime',
        '--file',
        input,
        '--operation',
        '-',
        '--json',
        '--read-only',
      ],
      JSON.stringify(operation),
    ),
  ).value,
  access,
)

const desk = standalone(project)
try {
  for (const [i, request] of requests.entries()) {
    const result = desk.request(request)
    assert.ok(result.ok)
    assert.deepEqual(result.value, expected.results[i])
  }
  assert.deepEqual(
    desk.frame().worlds.map((w) => [w.handle, w.steps, w.status, w.clock]),
    expected.frame.worlds.map((w) => [w.handle, w.steps, w.status, w.clock]),
  )
} finally {
  desk.close()
}

function mcp(readOnly, ...calls) {
  const lines =
    [
      '{',
      { id: 'early', method: 'tools/list' },
      {
        id: 'init',
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'everlight-tests', version: '1' },
        },
      },
      { method: 'notifications/initialized' },
      `{"jsonrpc":"2.0","id":"duplicate","method":"tools/call","params":{"name":"everlight.run","arguments":{"project":${duplicate}}}}`,
      { id: 'list', method: 'tools/list' },
      ...calls.map(([verb, args], id) => ({
        id,
        method: 'tools/call',
        params: { name: 'everlight.' + verb, arguments: args ?? {} },
      })),
    ]
      .map((m) => (typeof m === 'string' ? m : JSON.stringify({ jsonrpc: '2.0', ...m })))
      .join('\n') + '\n'
  const replies = launch(['scripts/runtime-mcp.mjs', ...(readOnly ? ['--read-only'] : [])], lines)
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row))
  const [broken, early, init, ambiguous, list, ...results] = replies
  assert.equal(broken.error.code, -32700)
  assert.equal(early.error.code, -32600)
  assert.equal(init.result.protocolVersion, '2025-11-25')
  assert.equal(ambiguous.error.code, -32700)
  assert.equal(ambiguous.id, null)
  assert.equal(list.id, 'list')
  assert.equal(results.length, calls.length)
  return {
    names: list.result.tools.map((t) => t.name),
    results: results.map(({ id, result, error }, i) => {
      assert.equal(id, i)
      if (error) return { error }
      assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text))
      assert.equal(result.isError, !result.structuredContent.ok)
      return result.structuredContent
    }),
  }
}
const { names, results } = mcp(
  false,
  ['get_schema', { id: 'runtimeRequest' }],
  ['compile', { project }],
  ['run', { project }],
  ...requests.map(({ verb, ...args }) => [verb, args]),
  ['apply', { change: requests[1].change }],
  ['observe'],
  ['close'],
  ['observe'],
  ['unknown'],
)
assert.equal(names.length, 13)
assert.deepEqual(results[0], standardSchemas.json('runtimeRequest'))
assert.deepEqual(results[1].value, plan)
assert.deepEqual(results[2].value, runtime.simulate(plan).frame)
assert.deepEqual(
  results.slice(3, 7).map((r) => r.value),
  expected.results,
)
assert.equal(results[7].error.code, 'runtime.revision')
assert.deepEqual(results[8].value, expected.frame)
assert.ok(results[9].value.closed)
assert.equal(results[10].error.code, 'runtime.session')
assert.equal(results[11].error.code, -32602)
const limited = mcp(
  true,
  ['run', { project }],
  ['validate', { project }],
  ['execute', { operation: requests[0].operation }],
)
assert.deepEqual(
  limited.names,
  ['get_schema', 'validate', 'compile', 'analyze', 'explain', 'diff'].map((name) => 'everlight.' + name),
)
assert.equal(limited.results[0].error.code, -32602)
assert.equal(limited.results[1].value.hash, plan.hash)
assert.equal(limited.results[2].error.code, -32602)
const failure = structuredClone(suite)
failure.tests[0].checks[0].condition.right = 99
const cases = mcp(
  false,
  ['run', { project }],
  ['analyze', { project, operation }],
  ['run_tests', { suite }],
  ['run_tests', { suite: failure }],
  ['observe'],
)
assert.deepEqual(cases.results[1].value, access)
assert.deepEqual(cases.results[2].value, report)
assert.deepEqual(cases.results[3].value, testing.runTests(failure))
assert.equal(cases.results[3].value.passed, false)
assert.deepEqual(cases.results[4].value, cases.results[0].value)
const invalid = mcp(
  false,
  ['compile', { project: { ...project, ['__proto__']: 1 } }],
  ['validate', { project, extra: true }],
)
assert.equal(invalid.results[0].error.code, 'declaration.value')
assert.equal(invalid.results[1].ok, false)
assert.equal(
  spawnSync(process.execPath, ['scripts/runtime-mcp.mjs', '--readonly'], { input: '' }).status,
  2,
)
console.log('DSL, JSON, editor, CLI and MCP agree on plan, requests, revisions and observations')
