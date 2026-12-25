import assert from 'node:assert/strict'
import { copyFile, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { EngineFault } from '../src/core.js'
import { localEnvironment } from '../src/node.js'
import { project } from './sessions.js'
import { root } from './process.js'

const preview = ['--read-only', '--dry-run']
test('new documents and checkpoints reject occupied destinations even when only previewed', async (t) => {
  const { dir, call, create } = await project(t)
  const start = ['create', 'project', 'trip']
  const build = ['build', '-f', 'trip.project.json', '--output', 'boreal.json']
  const layout = [
    'create',
    'workspace',
    'test',
    '--workspace',
    '--world',
    'boreal.json',
    '--output',
    'tools.yaml',
  ]
  for (const args of [start, build, layout, create]) {
    const files = await readdir(dir)
    const projected = call([...args, ...preview]).value
    assert.deepEqual(await readdir(dir), files)
    assert.deepEqual(call(args).value, { ...projected, applied: true })
    const stable = await readdir(dir)
    for (const mode of [preview, []])
      assert.equal(call([...args, ...mode], 1).error.code, 'revision.conflict')
    assert.deepEqual(await readdir(dir), stable)
  }
})

test('planning enforces project limits, link and lock rules without opening a writer', async (t) => {
  const { dir, call } = await project(t)
  await copyFile(join(root, 'examples/studio/worlds/01-boreal.json'), join(dir, 'base.json'))
  await symlink('base.json', join(dir, 'linked.json'))
  await mkdir(join(dir, 'actual'))
  await symlink('actual', join(dir, 'other'))
  await writeFile(join(dir, '.base.json.everlight.lock'), 'active')
  const names = await readdir(dir)
  const before = await readFile(join(dir, 'base.json'))
  for (const [file, code] of [
    ['../outside.json', 'file.scope'],
    ['linked.json', 'file.link'],
    ['other/new.json', 'file.link'],
    ['missing/new.json', 'file.write'],
  ]) {
    const create = ['create', 'project', 'trip', '--output', file]
    assert.equal(call([...create, ...preview], 1).error.code, code)
  }
  const target = ['feature', 'east-guard', 'height', '510m', '-f']
  assert.equal(call(['plan', ...target, 'linked.json'], 1).error.code, 'file.link')
  assert.equal(call(['plan', ...target, 'base.json'], 1).error.code, 'revision.busy')
  assert.equal(call(['set', ...target, 'base.json', ...preview], 1).error.code, 'revision.busy')
  assert.deepEqual(await readFile(join(dir, 'base.json')), before)
  assert.deepEqual(await readdir(dir), names)
  assert.deepEqual(await readdir(join(dir, 'actual')), [])
})

test('a preview rejects a late change and an oversized candidate before staging bytes', async (t) => {
  const { dir } = await project(t)
  const store = localEnvironment(dir).documents!
  const names = await readdir(dir)
  const file = 'inputs.json'
  const original = await readFile(join(dir, file), 'utf8')
  const revision = store.revision(original)
  await store.check(file, revision, '[]')
  await assert.rejects(
    store.check('new.json', null, '가'.repeat(1_500_000)),
    (error) =>
      error instanceof EngineFault &&
      error.data.code === 'input.limit' &&
      error.data.context.limit === 4194304,
  )
  await writeFile(join(dir, file), '{}')
  await assert.rejects(
    store.check(file, revision, '[]'),
    (error) =>
      error instanceof EngineFault &&
      error.data.code === 'revision.conflict' &&
      error.data.context.expected === revision,
  )
  assert.equal(await readFile(join(dir, file), 'utf8'), '{}')
  assert.deepEqual(await readdir(dir), names)
})
