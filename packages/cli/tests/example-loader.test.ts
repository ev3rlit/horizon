import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { compileIndex } from '../../capability/src/compile.js'
import { workspace } from '../../capability/tests/fixture.js'
import { runCli } from '../src/cli.js'
import { createRegistry, type Environment } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { processRun, root } from './process.js'

const registry = createRegistry()
const legacy = JSON.stringify({
  schemaVersion: 2,
  typescript: '7',
  packages: [],
  modules: [],
  functions: [],
  types: [],
  constants: [],
  guides: [],
  diagnostics: [],
  hash: 'v2',
})
function readonlyHost(raw?: string): Environment {
  return {
    project: '.',
    permissions: ['read'],
    read: () => assert.fail('No project files should be read'),
    apiIndex: async () => raw,
    trialPool: () => assert.fail('No worker may be started'),
    documents: {
      revision: () => assert.fail('No writes'),
      check: () => assert.fail('No writes'),
      commit: () => assert.fail('No writes'),
    },
  }
}

async function query(host: Environment, args: string[], status = 0) {
  const result = await runCli([...args, '--json'], registry, 'loader', () => host)
  assert.equal(result.code, status, result.stderr || result.stdout)
  const body = JSON.parse(result.stdout)
  if (status === 0) return body.value
  assert.equal(body.error.kind, 'rejection')
  assert.equal(body.error.phase, 'validation')
  return body.error
}

test('I4: only the new resource requires v3. Damage never looks like an empty publication', async () => {
  for (const resource of ['guide', 'api', 'function'])
    assert.deepEqual(await query(readonlyHost(legacy), ['get', resource]), [])
  for (const [raw, reason] of [
    [undefined, 'missing'],
    [legacy, 'legacy'],
    ['{', 'invalid'],
    ['{"schemaVersion":3}', 'invalid'],
    ['{"schemaVersion":4}', 'unsupported'],
  ]) {
    const error = await query(readonlyHost(raw), ['get', 'example'], 1)
    assert.equal(error.code, 'api.index')
    assert.equal(error.context.reason, reason)
    assert.equal(error.context.origin, 'host')
    assert.match(error.message, /build:core/)
  }
})

test('I3/I4: dynamic spreads, ambiguous suffixes, read-only ports and a throwing module', async () => {
  using space = workspace({
    'src/index.ts': 'export function terrain() { return true }\nexport type Soil = string',
    'examples/catalog.json': JSON.stringify({
      version: 1,
      projects: [
        {
          project: 'examples/tsconfig.json',
          entries: [{ file: 'a/calm.scene.ts' }, { file: 'b/calm.scene.ts' }, { file: 'sun.scene.ts' }],
        },
      ],
    }),
    'examples/tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        types: [],
        paths: { garden: ['../src/index.ts'] },
      },
      include: ['**/*.ts'],
    }),
    'examples/b/calm.scene.ts': 'export default false',
    'examples/sun.scene.ts': 'export default true',
  })
  const marker = join(space.root, 'executed')
  space.write({
    'examples/a/calm.scene.ts': `
    import { terrain } from 'garden'
    import { writeFileSync } from 'node:fs'
    writeFileSync(${JSON.stringify(marker)}, 'ran')
    throw new Error('example executed')
    declare function options(): { ground?: boolean }
    function waterScene({ground}: {ground?:boolean}) { return ground ? terrain() : false }
    export default waterScene({...options()})
  `,
  })
  const index = compileIndex(space.root)
  assert.equal(index.schemaVersion, 3)
  const raw = JSON.stringify(index)
  const host = readonlyHost(raw)
  const source = {
    ...host,
    apiIndex: async () => assert.fail('Only the preferred port may be called'),
    async apiIndexSource() {
      assert.equal(this, source)
      reads++
      return {
        raw,
        origin: 'host' as const,
        attempts: [],
        workspaceEntries: ['examples/a/calm.scene.ts'],
      }
    },
  }
  let reads = 0
  const detail = await query(source, ['describe', 'example', 'a/calm'])
  assert.equal(reads, 1)
  const [item] = detail.items
  assert.equal(item.sourceAccess, 'workspace')
  assert.ok(
    item.calls.some(
      (call: { api: string; state: string }) =>
        call.api === 'garden#terrain' && call.state === 'unknown',
    ),
  )
  assert.ok(
    item.inputs.some(
      (input: { key: string; state: string }) => input.key === 'ground' && input.state === 'unknown',
    ),
  )
  const selected = await query(host, ['describe', 'example', 'calm,sun,missing'])
  assert.deepEqual(selected.ambiguous, { calm: ['a/calm', 'b/calm'] })
  assert.deepEqual(selected.missing, ['missing'])
  assert.equal(selected.items[0].sourceAccess, 'reference')
  assert.equal((await query(host, ['describe', 'example', 'calm'], 1)).code, 'example.ambiguous')
  assert.equal((await query(host, ['find', 'example', '--api', 'Soil'])).total, 0)
  assert.equal((await query(host, ['find', 'example', '--api', 'terrain'])).total, 1)
  assert.equal(existsSync(marker), false)
  const tampered = readonlyHost(JSON.stringify({ ...index, typescript: 'tampered' }))
  assert.equal((await query(tampered, ['get', 'guide'], 1)).context.reason, 'hashMismatch')
  const invalid = readonlyHost(JSON.stringify({ ...index, catalog: { ...index.catalog, sites: [] } }))
  assert.equal((await query(invalid, ['get', 'api'], 1)).context.reason, 'invalid')
  // An invalid local file must keep precedence over a compatible CLI installation.
  space.write({
    'node_modules/everlight-engine/package.json': JSON.stringify({
      name: 'everlight-engine',
      exports: { './api.json': './api.json' },
    }),
    'node_modules/everlight-engine/api.json': '{',
  })
  const local = { ...localEnvironment(space.root), project: '.' }
  const rejected = await query(local, ['get', 'example'], 1)
  assert.equal(rejected.context.reason, 'invalid')
  assert.deepEqual(rejected.context.attempts, [{ origin: 'project', code: 'ok' }])
  space.write({ 'node_modules/everlight-engine/api.json': raw })
  const installed = await query(local, ['describe', 'example', 'a/calm'])
  assert.equal(installed.index.origin, 'project')
  assert.equal(installed.items[0].sourceAccess, 'reference')
  assert.equal(existsSync(marker), false)
})

test('I4: project resolution records successes and every failed origin in search order', async () => {
  const base = await localEnvironment(root).apiIndexSource!()
  for (const dir of ['.', 'examples/rendering', 'examples/passage', 'examples/deskwar']) {
    const host = localEnvironment(join(root, dir))
    const selected = await host.apiIndexSource!()
    assert.equal(selected.attempts[0].origin, 'project')
    if (selected.attempts[0].code !== 'ok') {
      assert.equal(selected.attempts[1].origin, 'cli')
      if (!selected.raw) {
        const failure = await query({ ...host, project: '.' }, ['get', 'api'], 1)
        assert.equal(failure.context.reason, 'missing')
        assert.deepEqual(failure.context.attempts, selected.attempts)
      }
    } else {
      assert.equal(selected.origin, 'project')
      assert.equal(selected.attempts.length, 1)
      assert.equal(selected.raw, readFileSync(selected.path!, 'utf8'))
    }
    if (dir === 'examples/rendering') assert.equal(selected.path, base.path)
    if (dir !== '.') {
      const specified = await localEnvironment(join(root, dir, '../..')).apiIndexSource!()
      assert.equal(specified.path, base.path)
    }
  }
})

// Test the real pre-upgrade binary when the preserved A/B build is available.
const previous = process.env.EVERLIGHT_OLD_CLI
const current = process.env.EVERLIGHT_TEST_INDEX ?? process.env.EVERLIGHT_API_INDEX
test(
  'I4: the format-2 CLI rejects format 3 and has no example command',
  { skip: !previous || !current },
  () => {
    using project = workspace({
      'node_modules/everlight-engine/package.json': JSON.stringify({
        name: 'everlight-engine',
        exports: { './api.json': './api.json' },
      }),
      'node_modules/everlight-engine/api.json': readFileSync(current!, 'utf8'),
    })
    for (const [kind, code] of [
      ['api', 'api.index'],
      ['example', 'resource.unknown'],
    ]) {
      const run = processRun(['get', kind, '--project', project.root, '--json'], undefined, [previous!])
      assert.equal(run.status, 1, run.stdout || run.stderr)
      assert.equal(JSON.parse(run.stdout || run.stderr).error.code, code)
    }
  },
)
