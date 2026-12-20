import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { z } from 'zod'
import { parseArgv } from '../src/argv.js'
import { EngineFault } from '../src/core.js'
import { createRegistry, execute, operation } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { project } from './sessions.js'

const problem = (code: string) => (error: unknown) =>
  error instanceof EngineFault && error.data.code === code
const bytes = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 0x80])
const file = 'summit.png'
test('binary storage hashes raw bytes and snapshots a subarray before the first await', async (t) => {
  const { dir } = await project(t)
  const host = localEnvironment(dir),
    store = host.binaryFiles!
  const all = Buffer.from([0, ...bytes(), 128])
  const view = all.subarray(1, -1)
  const revision = await store.revision(view)
  assert.equal(revision, 'sha256:' + createHash('sha256').update(bytes()).digest('hex'))
  const before = await readdir(dir)
  await store.check(file, null, view)
  assert.deepEqual(await readdir(dir), before)
  const writing = store.commit(file, null, view)
  all.fill(0)
  await writing
  assert.deepEqual(await readFile(join(dir, file)), Buffer.from(bytes()))
  const next = new Uint8Array([0, 255, 128, 0])
  await store.check(file, revision, next)
  await store.commit(file, revision, next)
  for (const save of [store.check, store.commit]) {
    await assert.rejects(save(file, revision, bytes()), problem('revision.conflict'))
    await assert.rejects(save(file, null, bytes()), problem('revision.conflict'))
  }
  assert.deepEqual(await readFile(join(dir, file)), Buffer.from(next))
  assert.deepEqual((await readdir(dir)).sort(), [...before, file].sort())
})
test('binary publication checks the path, version, byte budget and lock without touching the original', async (t) => {
  const { dir } = await project(t)
  const store = localEnvironment(dir).binaryFiles!
  const old = bytes()
  await writeFile(join(dir, file), old)
  const revision = await store.revision(old)
  await symlink(file, join(dir, 'linked.png'))
  await writeFile(join(dir, '.' + file + '.everlight.lock'), 'busy')
  const before = await readdir(dir)
  for (const save of [store.check, store.commit]) {
    await assert.rejects(save('../escape.png', null, bytes()), problem('file.scope'))
    await assert.rejects(save('linked.png', revision, bytes()), problem('file.link'))
    await assert.rejects(save(file, revision, bytes()), problem('revision.busy'))
    await assert.rejects(
      save('huge.png', null, new Uint8Array(16 * 1024 * 1024 + 1)),
      problem('input.limit'),
    )
  }
  const signal = AbortSignal.abort()
  await assert.rejects(
    localEnvironment(dir, { signal }).binaryFiles!.commit('new.png', null, old),
    problem('command.cancelled'),
  )
  assert.deepEqual(await readFile(join(dir, file)), Buffer.from(old))
  assert.deepEqual(await readdir(dir), before)
})
test('only one contender can replace a large frame, even with the same starting revision', async (t) => {
  const { dir } = await project(t)
  const a = localEnvironment(dir).binaryFiles!,
    b = localEnvironment(dir).binaryFiles!
  const original = new Uint8Array(4 * 1024 * 1024 + 1).fill(0xc1)
  await a.commit(file, null, original)
  const base = await a.revision(original)
  const frames = [bytes(), new Uint8Array([128, 0, 255])]
  const race = await Promise.allSettled([
    a.commit(file, base, frames[0]),
    b.commit(file, base, frames[1]),
  ])
  const winner = race.findIndex((result) => result.status === 'fulfilled')
  assert.ok(winner >= 0)
  const lost = race[1 - winner]
  assert.ok(lost.status === 'rejected')
  assert.ok(problem('revision.busy')(lost.reason) || problem('revision.conflict')(lost.reason))
  assert.deepEqual(await readFile(join(dir, file)), Buffer.from(frames[winner]))
  assert.equal(
    (await readdir(dir)).some((name) => name.endsWith('.lock') || name.endsWith('.tmp')),
    false,
  )
})
test('only edit operations can publish binary output, including when the host has no text store', async (t) => {
  const { dir } = await project(t)
  const registry = createRegistry({
    kind: 'image-test',
    summary: 'Probe image publication',
    operations: [
      ...(['read', 'execute', 'edit'] as const).map((effect) =>
        operation({
          effect,
          verb: effect,
          permissions: [effect, 'filesystem'],
          ...(effect === 'edit' && { previewPermissions: ['preview', 'filesystem'] as const }),
          args: z.strictObject({ dryRun: z.boolean().optional() }),
          result: z.boolean(),
          summary: 'try a write',
          async run({ env }) {
            await env.binaryFiles!.commit(file, null, bytes())
            return true
          },
        }),
      ),
      operation({
        effect: 'read',
        verb: 'inspect',
        permissions: ['read'],
        summary: 'No filesystem',
        args: z.strictObject({}),
        result: z.boolean(),
        run: ({ env }) => env.binaryFiles === undefined,
      }),
    ],
  })
  const env = { ...localEnvironment(dir), documents: undefined }
  const command = (verb: string, ...flags: string[]) =>
    parseArgv([verb, 'image-test', ...flags], registry, 'probe', dir).command
  for (const probe of [command('read'), command('execute'), command('edit', '--dry-run')]) {
    const result = await execute(probe, env, registry)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'permission.denied')
  }
  assert.ok(!(await readdir(dir)).includes(file))
  const hidden = await execute(command('inspect'), { ...env, permissions: ['read'] }, registry)
  assert.ok(hidden.ok && hidden.value === true)
  assert.ok((await execute(command('edit'), env, registry)).ok)
  assert.deepEqual(await readFile(join(dir, file)), Buffer.from(bytes()))
})
