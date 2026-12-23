import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { readFileSync } from 'node:fs'
import * as runtime from '../../../src/engine/declaration/index.js'
import { standardSchemas } from '../../../src/engine/schemas/index.js'
import { runCli } from '../src/cli.js'
import { createRegistry, type Environment } from '../src/index.js'
import { liveWorldResource } from '../src/live-world.js'

const project = {
  kind: 'runtime',
  version: 1,
  definitions: [
    {
      kind: 'world',
      id: 'room',
      entities: [{ kind: 'entity', id: 'hero', components: { health: 100 } }],
    },
  ],
  instances: [{ kind: 'world.instance', id: 'A', definition: 'room', state: 'paused' }],
}
const patch = {
  baseRevision: 0,
  patch: [{ op: 'replace', path: '/instances/A/state', value: 'running' }],
}
const resume = { verb: 'apply', change: patch }
const program = [resume, { verb: 'observe' }]

function fixture(
  permissions: Environment['permissions'] = ['read', 'filesystem', 'execute', 'control'],
) {
  const documents: Record<string, string> = {
    'room.json': JSON.stringify(project),
    'room.yaml': stringify(project),
    'requests.yaml': stringify(program),
    'damage.yaml': readFileSync(
      new URL('../../../examples/multi-world-runtime/damage.tests.yaml', import.meta.url),
      'utf8',
    ).replace('right: 80', 'right: 99'),
    'stale.json': JSON.stringify([resume, resume]),
    'missing.yaml': stringify({
      ...project,
      instances: [{ ...project.instances[0], definition: 'unknown' }],
    }),
  }
  const reads: string[] = []
  const registry = createRegistry(liveWorldResource(async () => assert.fail('Unexpected live command')))
  const env: Environment = {
    project: '.',
    permissions,
    async read(path) {
      reads.push(path)
      return documents[path] ?? assert.fail('Unexpected file ' + path)
    },
  }
  async function cli(line: string, code = 0) {
    const response = await runCli([...line.split(' '), '--json'], registry, 'runtime-test', () => env)
    assert.equal(response.code, code, response.stderr + response.stdout)
    return JSON.parse(response.stdout)
  }
  return { cli, reads }
}

test('runtime and project commands preserve normalized JSON and YAML semantics', async () => {
  const { cli } = fixture()
  const plan = runtime.compile(project)
  for (const kind of ['project', 'runtime']) {
    assert.deepEqual((await cli('compile ' + kind + ' --file room.yaml')).value, plan)
    assert.equal((await cli('validate ' + kind + ' --file room.json --read-only')).value.hash, plan.hash)
    assert.deepEqual((await cli('run ' + kind + ' --file room.json')).value, runtime.simulate(plan))
  }
  assert.deepEqual(
    (await cli('run runtime --file room.json --program requests.yaml')).value,
    runtime.simulate(plan, program),
  )
  assert.deepEqual(
    (await cli('explain runtime hero --file room.yaml')).value,
    runtime.explain(plan, 'hero'),
  )
  assert.deepEqual((await cli('diff runtime --file room.yaml --against room.json')).value, {
    changes: [],
    truncated: false,
  })
})

test('schema discovery returns the SDK documents including shared references', async () => {
  const { cli } = fixture()
  for (const suffix of ['', 'Ability', 'Change', 'Operation', 'Query', 'Request']) {
    const name = 'runtime' + (suffix ? '-' + suffix.toLowerCase() : '')
    const doc = standardSchemas.json('runtime' + suffix)
    assert.ok(doc.ok)
    assert.deepEqual((await cli('get schema ' + name)).value, doc.value)
  }
})

test('a failing runtime test reports its exact condition, expected and actual fields', async () => {
  const { cli } = fixture()
  const report = await cli('run test damage --file damage.yaml', 1)
  assert.equal(report.error.code, 'test.mismatch')
  assert.equal(report.locations[0].file, 'damage.yaml')
  assert.equal(report.locations[0].match, 'exact')
  assert.deepEqual(report.locations[0].source, ['tests', 0, 'checks', 0])
  const [failure] = report.observed.cases[0].failures
  assert.equal(failure.target, 'player.health')
  assert.equal(failure.expected, 99)
  assert.equal(failure.actual, 80)
})

test('runtime reference and request diagnostics point to the correct document', async () => {
  const { cli } = fixture()
  const missing = await cli('validate project --file missing.yaml', 1)
  assert.equal(missing.error.code, 'runtime.definition')
  assert.deepEqual(missing.locations[0].source, ['instances', 0, 'definition'])
  const stale = await cli('run runtime --file room.yaml --program stale.json', 1)
  assert.equal(stale.error.code, 'runtime.revision')
  assert.deepEqual(stale.locations[0].source, [1, 'change', 'baseRevision'])
  assert.equal(stale.locations[0].file, 'stale.json')
  assert.equal((await cli('run runtime --file room.yaml')).value.frame.revision, 0)
})

test('isolated simulation needs execute, and live writes need control before reading files', async () => {
  const { cli, reads } = fixture(['read', 'filesystem'])
  for (const line of ['run runtime --file room.yaml', 'run project --file room.yaml']) {
    assert.equal((await cli(line, 1)).error.code, 'permission.denied')
  }
  assert.deepEqual(reads, [])
  const allowed = fixture()
  for (const verb of ['apply', 'execute']) {
    const denied = await allowed.cli(
      verb + ' live-world --live descriptor.json --file requests.yaml --read-only',
      1,
    )
    assert.equal(denied.error.code, 'permission.denied')
  }
  assert.deepEqual(allowed.reads, [])
})
