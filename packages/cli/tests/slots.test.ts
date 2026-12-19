import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { persistence, migrate } from '../../../src/engine/persistence/index.js'
import { ok } from '../../../src/engine/result.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { entry, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const key = 'northern.expedition'
const config = ['-f', 'policy.yaml']
const inspect = ['inspect', 'slot', 'night', ...config]
const list = ['get', 'slots', ...config]
const store = ['save', 'slot', 'night', ...config, '--session', 'summit']
async function fixture(t: TestContext) {
  const base = await project(t)
  await copyFile(
    root + 'packages/cli/examples/expedition.persistence.yaml',
    join(base.dir, 'policy.yaml'),
  )
  const start = base.call(base.create).value
  const path = join(base.dir, '.everlight.save.' + key + '.night.json')
  const bytes = () => readFile(path, 'utf8')
  return { ...base, start, path, bytes }
}

test('project slots are scoped by game, previewable and exportable into an independent session', async (t) => {
  const { dir, call, content, flags, start, bytes } = await fixture(t)
  const before = await content()
  const files = await readdir(dir)
  assert.deepEqual(call(list).value, { id: key, slots: [] })
  assert.equal(call(inspect, 1).error.code, 'save.missing')
  assert.equal(call([...store, '--read-only'], 1).error.code, 'permission.denied')
  const args = [...store, '--session-revision', start.revision]
  const preview = call([...args, '--dry-run', '--read-only']).value
  assert.deepEqual(preview, {
    id: key,
    slot: 'night',
    gameVersion: 1,
    revision: 1,
    applied: false,
    source: {
      id: 'summit',
      revision: start.revision,
      generation: start.generation,
      latest: start.latest,
    },
  })
  assert.deepEqual(await readdir(dir), files)
  assert.deepEqual(call(args).value, { ...preview, applied: true })
  const original = await bytes()
  assert.deepEqual(call(list).value, { id: key, slots: ['night'] })
  assert.equal(call(args, 1).error.code, 'save.conflict')
  assert.equal(call([...args, ...pin('2')], 1).error.code, 'save.conflict')
  assert.equal(
    call([...store, '--session-revision', 'old', ...pin('1')], 1).error.code,
    'revision.conflict',
  )
  const projected = call([...inspect, '--at', '5.5s', '--trace']).value
  assert.equal(projected.state.values['Scout.speed'], 3.2)
  assert.deepEqual(
    projected.outputs.map((x: { name: string }) => x.name),
    ['cold'],
  )
  const exported = processRun(['export', 'slot', 'night', ...config, '--pass-through', ...flags])
  assert.equal(exported.status, 0, exported.stderr)
  assert.equal(exported.stderr, '')
  assert.deepEqual(JSON.parse(exported.stdout), JSON.parse(original))
  assert.deepEqual(
    call(['import', 'session', 'morning', '--stdin'], 0, exported.stdout).value.state,
    start.state,
  )
  assert.equal(await content(), before)
  await writeFile(join(dir, 'coast.json'), JSON.stringify(persistence('northern.expedition.coast', 1)))
  assert.deepEqual(call(['get', 'slots', '-f', 'coast.json']).value.slots, [])
  assert.equal(
    call(['save', 'slot', 'night', '-f', 'coast.json', '--session', 'summit']).value.revision,
    1,
  )
  assert.deepEqual(call(list).value.slots, ['night'])
  assert.equal(await bytes(), original)
  const stepped = call(['step', 'session', 'summit', '--at', '5.5s', ...pin(start.revision)]).value
  assert.equal(call([...args, ...pin('1')], 1).error.code, 'revision.conflict')
  assert.equal(call([...store, ...pin('1'), '--dry-run']).value.applied, false)
  assert.equal(await bytes(), original)
  assert.equal(call([...store, ...pin('1')]).value.revision, 2)
  assert.deepEqual(call(inspect).value.state, stepped.state)
})

test('two slot writers cannot publish one expected revision twice, even when file bytes race', async (t) => {
  const { call, dir, flags, bytes, path } = await fixture(t)
  const attempt = async (expected: string) => {
    const result = await promisify(execFile)(
      process.execPath,
      [...entry, ...store, ...pin(expected), ...flags, '--json'],
      { cwd: root, timeout: 15000 },
    ).catch((e: { code: number; stdout: string; stderr: string }) => {
      assert.equal(e.code, 1)
      return e
    })
    assert.equal(result.stderr, '')
    return JSON.parse(result.stdout)
  }
  for (const revision of [0, 1]) {
    const replies = await Promise.all([attempt(String(revision)), attempt(String(revision))])
    assert.equal(replies.filter((r) => r.ok).length, 1)
    assert.ok(['save.conflict', 'revision.busy'].includes(replies.find((r) => !r.ok).error.code))
    assert.equal(call(inspect).value.revision, revision + 1)
  }
  const env = localEnvironment(dir)
  const registry = createRegistry()
  const { command } = parseArgv([...store, ...pin('2'), ...flags], registry, 'race')
  const changed = (await bytes()) + '\n'
  const response = await execute(
    command,
    {
      ...env,
      documents: {
        ...env.documents!,
        async commit(...args) {
          await writeFile(path, changed)
          await env.documents!.commit(...args)
        },
      },
    },
    registry,
  )
  assert.ok(!response.ok)
  assert.equal(response.error.code, 'save.conflict')
  assert.equal(response.error.cause?.code, 'revision.conflict')
  assert.equal(await bytes(), changed)
  assert.ok((await readdir(dir)).every((f) => !f.endsWith('.lock') && !f.endsWith('.tmp')))
})

test('migration on slot read is explicit, in-memory and bound to the registered host', async (t) => {
  const { dir, bytes, call, flags } = await fixture(t)
  call(store)
  const before = await bytes()
  const upgrade = join(dir, 'upgrade.json')
  await writeFile(upgrade, JSON.stringify(persistence(key, 2)))
  const args = ['export', 'slot', 'night', '-f', 'upgrade.json']
  assert.equal(call(args, 1).error.code, 'save.migrationMissing')
  await writeFile(upgrade, JSON.stringify(persistence(key, 2, migrate(1, 'north.winter'))))
  assert.equal(call(args, 1).error.code, 'save.unknownMigration')
  const registry = createRegistry()
  let conversions = 0
  const env = localEnvironment(dir, {
    migrations: {
      'north.winter': (snapshot) => {
        conversions++
        return ok(snapshot)
      },
    },
  })
  const { command } = parseArgv([...args, ...flags], registry, 'migration')
  const response = await execute(command, env, registry)
  assert.ok(response.ok)
  assert.deepEqual(response.value, { ...JSON.parse(before), gameVersion: 2 })
  assert.equal(conversions, 1)
  assert.equal(await bytes(), before)
  const publish = parseArgv(
    ['save', 'slot', 'night', '-f', 'upgrade.json', '--session', 'summit', ...pin('1'), ...flags],
    registry,
    'publish',
  )
  const saved = await execute(publish.command, env, registry)
  assert.ok(saved.ok)
  const expected = await bytes()
  assert.equal(JSON.parse(expected).gameVersion, 2)
  assert.equal(call(inspect, 1).error.code, 'save.newer')
  assert.equal(call([...store, ...pin('2')], 1).error.code, 'save.newer')
  assert.equal(await bytes(), expected)
})

test('slot names, numeric revisions and damaged or misplaced entries fail before publishing', async (t) => {
  const { call, dir, flags, bytes, path } = await fixture(t)
  const registry = createRegistry()
  const env = localEnvironment(dir)
  for (const rev of ['01', '-1', '+1', '1.0', '1e1', '1 ', '9007199254740991']) {
    const { command } = parseArgv([...store, ...flags], registry, 'bad')
    const result = await execute(
      { ...command, context: { ...command.context, expectedRevision: rev } },
      env,
      registry,
    )
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'save.revision')
  }
  assert.equal(
    call(['save', 'slot', '../secret', ...config, '--session', 'summit'], 1).error.code,
    'schema.invalid',
  )
  call(store)
  const record = JSON.parse(await bytes())
  for (const invalid of [
    JSON.stringify({ ...record, slot: 'morning' }),
    JSON.stringify({ ...record, id: 'other' }),
    '{',
    Buffer.from([0xff]),
  ]) {
    await writeFile(path, invalid)
    call(inspect, 1)
    call([...store, ...pin('1')], 1)
    assert.deepEqual(await readFile(path), Buffer.from(invalid))
  }
})
