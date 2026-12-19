import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

const scout = JSON.parse(
  readFileSync(root + 'docs/features/verb-first-cli/inspect-scout.command.json', 'utf8'),
)
const validate = ['validate', 'command', '--stdin', '--locations']
const dispatch = ['--request', '-', '--locations']
const invalid = { ...scout, arguments: { file: 'never-read.yaml', at: 5.5 } }
const source = '\uFEFF# 🏔️ 북쪽\r\n' + stringify(invalid).replaceAll('\n', '\r\n')

test('validation and transport attach the same optional request ranges without reading the subject', async () => {
  const check = cli([...validate, '--request-id', 'check'], 1, source)
  const run = cli(dispatch, 1, source)
  assert.deepEqual(check.error, run.error)
  assert.equal(run.error.code, 'schema.invalid')
  assert.equal(check.requestId, 'check')
  assert.equal(run.requestId, scout.requestId)
  assert.deepEqual(check.locations, run.locations)
  const [first] = check.locations
  assert.equal(first.file, '-')
  assert.deepEqual(first.source, ['arguments', 'at'])
  assert.equal(source.slice(first.start.offset, first.end.offset), '5.5')
  const registry = createRegistry()
  let reads = 0
  const env: Environment = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'],
    async stdin() {
      return source
    },
    async read() {
      reads++
      assert.fail('subject was opened')
    },
  }
  const checked = await execute(parseArgv(validate, registry, 'check').command, env, registry)
  assert.deepEqual(checked, check)
  const bare = await execute(invalid, env, registry)
  assert.deepEqual(cli(['--request', '-'], 1, source), bare)
  assert.equal(reads, 0)
})

test('resolve unknown resources, unsupported verbs, argument unions and a second stdin to the saved command', () => {
  for (const [request, code, path] of [
    [{ ...scout, resource: { kind: 'absent' } }, 'resource.unknown', ['resource', 'kind']],
    [{ ...scout, verb: 'unknown' }, 'command.unsupported', ['verb']],
    [
      { ...scout, context: { ...scout.context, project: 'somewhere' } },
      'context.project',
      ['context', 'project'],
    ],
    [{ ...scout, resource: { kind: 'entity' } }, 'schema.invalid', ['resource', 'id']],
    [{ ...scout, protocolVersion: '8' }, 'schema.invalid', ['protocolVersion']],
    [
      { ...scout, arguments: { ...scout.arguments, replay: '-' } },
      'input.conflict',
      ['arguments', 'replay'],
    ],
    [{ ...scout, arguments: { file: '-' } }, 'input.conflict', ['arguments', 'file']],
  ] as const) {
    const failure = cli(dispatch, 1, JSON.stringify(request))
    assert.equal(failure.error.code, code)
    assert.deepEqual(failure.error.path, path)
    assert.equal(failure.locations[0].file, '-')
    assert.deepEqual(failure.locations[0].source, path[1] === 'id' ? ['resource'] : path)
  }
  const bad = {
    ...scout,
    verb: 'create',
    resource: { kind: 'batch' },
    arguments: { event: 'pickup', value: { amount: 'many' } },
  }
  const failure = cli(validate, 1, JSON.stringify(bad))
  assert.equal(failure.error.code, 'schema.invalid')
  // A record is the only possible outer type. With no matching outer type,
  // the validator instead retains the union's own path.
  assert.equal(failure.locations[0].validator, 'invalid_type')
  assert.deepEqual(failure.locations[0].source, ['arguments', 'value', 'amount'])
  assert.deepEqual(cli(dispatch, 1, JSON.stringify(bad)).locations, failure.locations)
  const neither = cli(
    validate,
    1,
    JSON.stringify({ ...bad, arguments: { ...bad.arguments, value: [] } }),
  )
  assert.equal(neither.locations[0].validator, 'invalid_union')
  assert.deepEqual(neither.locations[0].source, ['arguments', 'value'])
  const extra = JSON.stringify({ ...scout, permissions: ['edit'] })
  const root = cli(dispatch, 1, extra)
  assert.deepEqual(root.locations, cli(validate, 1, extra).locations)
  assert.deepEqual(root.locations[0].source, [])
})

test('target diagnostics and runtime causes win over the request document, and a transport flag has no forged source', async (t) => {
  const { dir, call } = await project(t)
  const file = 'inspect.command.json'
  const run = ['--request', file, '--locations']
  const request = {
    ...scout,
    context: { ...scout.context, project: dir },
    arguments: { file: 'game.yaml', at: '5kg' },
  }
  const save = async (value: unknown) => writeFile(join(dir, file), JSON.stringify(value))
  await save(request)
  const badTime = call(run, 1)
  assert.equal(badTime.error.code, 'time.invalid')
  assert.equal(badTime.locations[0].file, file)
  assert.deepEqual(badTime.locations[0].source, ['arguments', 'at'])
  await save({ ...request, arguments: { file: 'game.yaml', replay: '-' } })
  const broken = call(run, 1, '[{"at":1,"event":"shelter"}')
  assert.equal(broken.error.code, 'input.syntax')
  assert.equal(broken.locations[0].file, '-')
  assert.equal(broken.locations[0].match, 'syntax')
  await save({
    ...request,
    verb: 'create',
    resource: { kind: 'session', id: 'private' },
    arguments: { file: 'game.yaml' },
  })
  const denied = call([...run, '--read-only'], 1)
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(denied.locations, undefined)
  await save({
    ...request,
    verb: 'validate',
    resource: { kind: 'command' },
    arguments: { file: 'inner.json', locations: true },
  })
  await writeFile(join(dir, 'inner.json'), JSON.stringify({ ...invalid, context: request.context }))
  const child = call(run, 1)
  assert.equal(child.error.code, 'schema.invalid')
  assert.equal(child.locations[0].file, 'inner.json')
  assert.deepEqual(child.locations[0].source, ['arguments', 'at'])
  await save({
    ...request,
    verb: 'validate',
    resource: { kind: 'command' },
    arguments: { file: 'inner.json' },
  })
  const unlocated = call(run, 1)
  assert.deepEqual(unlocated.error, child.error)
  assert.equal(unlocated.locations, undefined)
})
