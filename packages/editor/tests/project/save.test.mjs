import test from 'node:test'
import assert from 'node:assert/strict'
import { harness, east, change } from './harness.mjs'
import { forest, control, manifestName } from './fixture.mjs'
test('the receipt for 510 cannot mark a subsequent edit of 520 as saved', async (t) => {
  const started = Promise.withResolvers(),
    deliver = Promise.withResolvers(),
    commands = []
  const { projects, editor, f, disk, edit } = await harness(t, {
    intercept: async (cmd, send) => {
      const result = await send()
      if (cmd.kind === 'write') {
        commands.push(cmd)
        if (commands.length === 1) {
          started.resolve()
          await deliver.promise
        }
      }
      return result
    },
  })
  const before = projects.file
  await edit(510)
  const first = projects.save()
  try {
    await Promise.race([started.promise, first.then(() => assert.fail(JSON.stringify(projects.error)))])
    assert.equal(projects.saving, true)
    await edit(520)
    assert.equal(east(editor.game.world).height, 520)
    assert.deepEqual(await disk(), change(f.world, 510))
  } finally {
    deliver.resolve()
  }
  assert.equal(await first, true)
  assert.equal(projects.dirty, true)
  assert.equal(projects.savedRevision, 1)
  assert.equal(projects.saving, false)
  assert.equal(await projects.save(), true)
  assert.equal(projects.dirty, false)
  assert.equal(projects.savedRevision, 2)
  assert.deepEqual(
    commands.map((x) => [x.documentId, x.revision, x.path]),
    [
      [before.documentId, 1, forest],
      [before.documentId, 2, forest],
    ],
  )
  assert.equal(commands[0].hash, before.hash)
  assert.notEqual(commands[1].hash, before.hash)
  assert.deepEqual(await disk(), change(f.world, 520))
  assert.deepEqual(await f.read(control), f.bytes[control])
  assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
})
test('queued requests capture each revision and only chain the preceding successful receipt', async (t) => {
  let release = Promise.withResolvers()
  const writes = []
  const { projects, edit, disk, f } = await harness(t, {
    intercept: async (cmd, run) => {
      if (cmd.kind !== 'write') return run()
      writes.push(cmd.revision)
      if (writes.length === 1) await release.promise
      return run()
    },
  })
  await edit(510)
  const first = projects.save()
  await edit(520)
  const second = projects.save()
  await edit(530)
  assert.deepEqual(writes, [1])
  release.resolve()
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.deepEqual(writes, [1, 2])
  assert.deepEqual(await disk(), change(f.world, 520))
  assert.ok(projects.dirty)
  assert.equal(projects.savedRevision, 2)
  assert.equal(await projects.save(), true)
  assert.equal(await projects.save(), true)
  assert.deepEqual(writes, [1, 2, 3])
  assert.deepEqual(await disk(), change(f.world, 530))
})
test('an edit outside the app wins even if the file watcher has not fired', async (t) => {
  const { projects, edit, f, editor } = await harness(t)
  await edit(510)
  const external = f.bytes[forest].toString().replace('Boreal Reach', 'External')
  await f.write(forest, external)
  assert.equal(await projects.save(), false)
  assert.equal(projects.error.code, 'project.conflict')
  assert.equal(east(editor.game.world).height, 510)
  assert.equal((await f.read(forest)).toString(), external)
  assert.ok(projects.dirty)
})
