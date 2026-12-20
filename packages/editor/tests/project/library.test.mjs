import test from 'node:test'
import assert from 'node:assert/strict'
import io from 'node:fs/promises'
import { harness } from './harness.mjs'
import { forest, manifestName } from './fixture.mjs'
import { declarePanel } from '../../src/panels/definition.ts'
const file = 'everlight.authoring.json'
const add = (editor, id = 'meter') =>
  editor.publishLibrary({ panels: [declarePanel({ id, title: id, version: 1, renderer: 'controls' })] })
test('only a live selected project may publish the fixed authoring file, never a supplied path or game', async (t) => {
  const { host, projects, editor, f } = await harness(t)
  assert.ok((await add(editor)).ok)
  const bytes = await f.read(file),
    stored = JSON.parse(bytes)
  assert.equal(stored.library.panels[0].id, 'meter')
  assert.deepEqual(await f.read(forest), f.bytes[forest])
  assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
  const command = {
    kind: 'publish-library',
    session: projects.folder.session,
    text: bytes.toString(),
    documentId: projects.file.documentId,
    path: forest,
  }
  assert.ok(!(await host.run(command)).ok)
  assert.ok(!(await host.run({ ...command, session: 'expired' })).ok)
  assert.ok(!(await host.run({ ...command, text: f.bytes[forest].toString() })).ok)
  assert.deepEqual(await f.read(file), bytes)
  assert.equal(editor.game.revision, 0)
})
test('read-only, a concurrent replacement and a failed atomic publish retain the original file and registration', async (t) => {
  let refuse = false
  const { editor, f } = await harness(t, {
    io: {
      ...io,
      rename: async (...args) => {
        if (refuse) throw Object.assign(Error('interrupted'), { code: 'ENOSPC' })
        return io.rename(...args)
      },
    },
  })
  assert.ok((await add(editor)).ok)
  const bytes = await f.read(file),
    base = editor.layoutRevision
  await io.chmod(f.path(file), 0o444)
  assert.equal((await add(editor, 'next')).error.code, 'project.readonly')
  await io.chmod(f.path(file), 0o600)
  refuse = true
  assert.equal((await add(editor, 'next')).error.code, 'project.space')
  assert.deepEqual(await f.read(file), bytes)
  refuse = false
  await f.write(file, bytes.toString() + '\n')
  assert.equal((await add(editor, 'next')).error.code, 'project.conflict')
  assert.equal((await f.read(file)).length, bytes.length + 1)
  assert.equal(editor.layoutRevision, base)
  assert.equal(editor.notes.definitions.length, 1)
  assert.ok(!(await io.readdir(f.root)).some((n) => n.endsWith('.tmp')))
})
test('a symlink or a file appearing after open never becomes an eligible first-write target', async (t) => {
  const { editor, f } = await harness(t)
  await io.symlink(f.path(forest), f.path(file))
  assert.ok(!(await add(editor)).ok)
  assert.deepEqual(await f.read(forest), f.bytes[forest])
  await io.unlink(f.path(file))
  await f.write(file, 'unrelated')
  assert.ok(!(await add(editor)).ok)
  assert.equal((await f.read(file)).toString(), 'unrelated')
  assert.equal(editor.notes.definitions, undefined)
})

test('opening a legacy layout cannot clear or redefine the published library or shadow its versions', async (t) => {
  const { editor, f } = await harness(t)
  const initial = editor.exportLayout()
  assert.ok((await add(editor)).ok)
  const before = await f.read(file)
  assert.ok(editor.openLayout(initial).ok)
  assert.deepEqual(
    editor.notes.definitions?.map((p) => p.id),
    ['meter'],
  )
  const conflict = structuredClone(editor.exportLayout())
  conflict.notes.definitions[0].title = 'alias'
  assert.equal(editor.openLayout(conflict).ok, false)
  assert.deepEqual(await f.read(file), before)
  assert.ok((await add(editor, 'chart')).ok)
  assert.deepEqual(
    JSON.parse(await f.read(file)).library.panels.map((p) => p.id),
    ['meter', 'chart'],
  )
})
