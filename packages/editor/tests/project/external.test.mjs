import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import io from 'node:fs/promises'
import { harness, change, east } from './harness.mjs'
import { forest, control } from './fixture.mjs'

test('reconcile clean edits once, retain camera bindings, suppress own changes, notice following external edit', async (t) => {
  const calls = []
  const { editor, projects, edit, f } = await harness(t, {
    install: async (world) => calls.push(east(world).height),
  })
  await edit(510)
  assert.ok(await projects.save())
  await projects.refresh()
  await projects.refresh()
  assert.deepEqual(calls, [510])
  const bindings = structuredClone(editor.workspace)
  const selected = { ...editor.selections }
  await f.write(forest, stringify(change(f.world, 530)))
  await projects.refresh()
  assert.deepEqual(calls, [510, 530])
  assert.deepEqual(editor.workspace, bindings)
  assert.deepEqual({ ...editor.selections }, selected)
  assert.equal(editor.history.peek('undo'), undefined)
  assert.equal(projects.dirty, false)
  assert.equal(projects.savedRevision, editor.game.revision)
  assert.equal(projects.external, undefined)
  await projects.refresh()
  assert.deepEqual(calls, [510, 530])
})
test(
  'losing directory access is not a deletion and preserves drafts during recovery',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 },
  async (t) => {
    const { editor, projects, f, edit } = await harness(t)
    await edit(510)
    editor.input('following', 'height', '497')
    const id = projects.file.documentId
    try {
      await io.chmod(f.path('worlds'), 0)
      await projects.refresh()
      assert.equal(projects.external?.kind, 'invalid')
      assert.equal(projects.external.error.code, 'project.permission')
      assert.ok(projects.folder.entries.find((e) => e.path === 'worlds')?.denied)
    } finally {
      await io.chmod(f.path('worlds'), 0o700)
    }
    await projects.refresh()
    assert.equal(projects.external, undefined)
    assert.equal(projects.file.documentId, id)
    assert.equal(east(editor.game.world).height, 510)
    assert.equal(editor.drafts.get('following').text, '497')
  },
)
test('broken or missing source never clears the open scene. Recovery rereads current content', async (t) => {
  const { projects, editor, f } = await harness(t)
  await f.write(forest, '[broken')
  await projects.refresh()
  assert.equal(projects.external.kind, 'invalid')
  assert.deepEqual(editor.game.world, f.world)
  await io.unlink(f.path(forest))
  await f.write('other.world.yaml', f.bytes[forest])
  await projects.refresh()
  assert.equal(projects.external.kind, 'missing')
  assert.equal(projects.file.path, forest)
  assert.deepEqual(editor.game.world, f.world)
  assert.equal(
    projects.folder.entries.some((e) => e.path === forest),
    false,
  )
  await f.write(forest, stringify(change(f.world, 529)))
  await projects.refresh()
  assert.equal(projects.external, undefined)
  assert.equal(east(editor.game.world).height, 529)
})
test('unconfirmed and dirty changes stay local. Review names a disk snapshot and must be renewed if it changes again', async (t) => {
  const { editor, projects, f, edit } = await harness(t)
  await edit(510)
  editor.input('following', 'height', '498')
  const next = (height) => f.write(forest, stringify(change(f.world, height)))
  await next(540)
  await projects.refresh()
  const review = projects.external
  assert.equal(review.kind, 'conflict')
  assert.equal(east(review.world).height, 540)
  assert.equal(projects.drafts, 1)
  assert.equal(await projects.save(), false)
  assert.equal(projects.error.code, 'project.conflict')
  await next(560)
  assert.equal(await projects.reload(review), false)
  assert.equal(east(editor.game.world).height, 510)
  assert.equal(projects.drafts, 1)
  assert.equal(east(projects.external.world).height, 560)
  assert.equal(await projects.reload(projects.external), true)
  assert.equal(east(editor.game.world).height, 560)
  assert.equal(projects.drafts, 0)
  assert.equal(projects.dirty, false)
  assert.equal(projects.external, undefined)
})
test('only the same file can follow a rename. History, drafts, layout undo, and document id stay bound', async (t) => {
  const { editor, projects, f, disk, host } = await harness(t)
  const prior = projects.file
  const next = 'worlds/renamed.world.yaml'
  const session = projects.folder.session
  assert.ok(editor.tab({ kind: 'new', at: editor.activeTab.id }).ok)
  editor.input('pinned', 'height', '514')
  const move = (path) =>
    host.run({
      kind: 'relink',
      session,
      from: prior.path,
      identity: prior.identity,
      documentId: prior.documentId,
      path,
    })
  assert.equal((await move(control)).ok, false)
  await io.rename(f.path(forest), f.path(next))
  assert.equal((await move(control)).ok, false)
  await projects.refresh()
  assert.equal(projects.file.documentId, prior.documentId)
  assert.equal(projects.file.path, next)
  assert.equal(editor.drafts.get('pinned').text, '514')
  assert.equal(editor.workspace.documents.world, next)
  assert.ok(editor.travelLayout('undo').ok)
  assert.equal(editor.workspace.documents.world, next)
  assert.equal(projects.layoutChanged, false)
  assert.equal(await projects.save(), true)
  assert.equal(east(await disk(next)).height, 514)
  assert.deepEqual(await f.read(control), f.bytes[control])
  await assert.rejects(f.read(forest), { code: 'ENOENT' })
})
test('an earlier read completing after a file switch cannot install stale content into a new editor', async (t) => {
  let delay = false
  const held = Promise.withResolvers(),
    reading = Promise.withResolvers()
  const { projects, f } = await harness(t, {
    intercept: async (cmd, send) => {
      const result = await send()
      if (delay && cmd.kind === 'read' && cmd.path === forest) {
        delay = false
        reading.resolve()
        await held.promise
      }
      return result
    },
  })
  await f.write(forest, stringify(change(f.world, 502)))
  delay = true
  const scan = projects.refresh()
  try {
    await Promise.race([reading.promise, scan.then(() => assert.fail('no current source read'))])
    await projects.open(control)
  } finally {
    held.resolve()
  }
  await scan
  assert.equal(projects.file.path, control)
  assert.equal(east(projects.editor.game.world).height, 470)
  assert.equal(projects.external, undefined)
})
