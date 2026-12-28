import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises'
import { localEnvironment } from '../src/node.js'
import { EngineFault } from '../src/core.js'
import { project } from './sessions.js'

test('a project edit guards all files, detects equal-text replacement and releases temporary locks', async (t) => {
  const { dir } = await project(t)
  const storage = localEnvironment(dir).documents!
  const entry = 'project.yaml',
    dep = 'layout.yaml'
  const path = join(dir, entry)
  await writeFile(path, 'before')
  await writeFile(join(dir, dep), 'module')
  const snapshot = async () => Promise.all([entry, dep].map((k) => storage.snapshot!(k)))
  const reads = await snapshot()
  await writeFile(join(dir, 'copy'), 'module')
  await rename(join(dir, 'copy'), join(dir, dep))
  await assert.rejects(
    storage.commitFrom!(entry, reads, 'wrong', () => {}),
    (error: unknown) => error instanceof EngineFault && error.data.code === 'model.project.conflict',
  )
  const latest = await snapshot()
  await assert.rejects(
    storage.commitFrom!(entry, latest, 'wrong', () => {
      throw Error('late cancellation')
    }),
    /late cancellation/,
  )
  assert.equal(await readFile(path, 'utf8'), 'before')
  const receipt = await storage.commitFrom!(entry, latest, 'after', () => {})
  assert.deepEqual(await storage.snapshot!(entry), { ...receipt, text: 'after' })
  await symlink(join(dir, dep), join(dir, 'alias'))
  await assert.rejects(
    storage.snapshot!('alias'),
    (error: unknown) => error instanceof EngineFault && error.data.code === 'model.project.path',
  )
  assert.deepEqual(
    (await readdir(dir)).filter((n) => n.includes('everlight')),
    [],
  )
})
