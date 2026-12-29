import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSession, createLiveGame, encodeLiveSource, type LiveParams } from 'everlight-engine/live'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { createLiveModel, createLiveUI } from '../../packages/editor/src/live/documents'
import { talusBars, talusProject } from '../../examples/procedural-modeling/pickup/authoring'
import { read } from '../../examples/procedural-modeling/pickup/parameters'
import { exportSlots } from '../../scripts/live/export.mjs'
const edit = {
  baseRevision: 0,
  patch: [{ op: 'replace', path: '/functions/critical/bound/rate', value: 3 }],
}
const hit = { operation: { kind: 'event', id: 'hit', value: 10 } }
test('LR10-11 · exact-plan checkpoint, immutable source, no lost updates on disk', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'live-output-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const slots = exportSlots(dir)
  const game = createLiveGame()
  const original = game.source()
  game.execute(hit)
  game.apply(edit)
  game.execute(hit)
  const session = openSession({ session: 'export', exportSource: slots.write })
  const target = session.register(game)
  session.grant('token', {
    writer: 'author',
    permissions: ['read', 'write', 'checkpoint'],
    slots: ['training-rule', 'save'],
  })
  t.after(() => session.close())
  async function output(sequence: number, fields: LiveParams = {}) {
    const params = {
      target,
      baseRevision: 1,
      slot: 'training-rule',
      expected: null,
      roots: ['Hero'],
      format: 'game.json',
      changeId: { writer: 'author', sequence },
      ...fields,
    }
    return (await session.dispatch(
      JSON.stringify({ jsonrpc: '2.0', method: 'live.export', params, id: sequence }),
      'token',
    )) as LiveParams
  }
  const a = (await output(1)).result
  assert.equal(a.status, 'applied')
  assert.deepEqual(a.dependencies, ['scaled', 'critical'])
  assert.deepEqual((await output(1)).result, a)
  const file = join(dir, a.file)
  const saved = await readFile(file, 'utf8')
  assert.equal((await output(2)).result.error.code, 'live.conflict')
  assert.equal((await output(3, { expected: 'old' })).result.error.code, 'live.conflict')
  assert.equal(
    (await output(4, { expected: a.digest })).result.error.code,
    'live.atomicWriteUnsupported',
  )
  assert.equal((await output(5, { slot: 'other' })).error.data.code, 'live.denied')
  assert.equal((await output(5, { roots: ['critical'] })).result.error.code, 'live.dependency')
  assert.equal(await readFile(file, 'utf8'), saved)
  const checkpoint = (await output(6, { slot: 'save', roots: undefined, format: 'checkpoint' })).result
  assert.equal(checkpoint.status, 'applied')
  const snapshot = JSON.parse(await readFile(join(dir, checkpoint.file), 'utf8'))
  const source = JSON.parse(saved)
  const clean = createLiveGame('arena', { source })
  const restored = createLiveGame('arena', {
    source,
    checkpoint: snapshot,
    onEmit: () => assert.fail('effect replay'),
  })
  assert.deepEqual([clean.observe().hp, restored.observe().hp, restored.observe().hits], [100, 50, 2])
  assert.throws(
    () => createLiveGame('arena', { source: original, checkpoint: snapshot }),
    /snapshot.plan/,
  )
  assert.equal(game.observe().hp, 50)
  clean.close()
  restored.close()
  await symlink(file, join(dir, 'save.game.json'))
  assert.equal((await output(7, { slot: 'save' })).result.error.code, 'live.conflict')
  assert.equal((await readdir(dir)).length, 3)
})
test('LC11 · atomic source graph, lock, invalid candidate and save failures preserve the last valid work', async (t) => {
  const model = createLiveModel({ open: talusProject('finish', 1780) })
  t.after(model.close)
  const source = model.source()
  const project = read(readModelProjectSync({ packageText: source }))
  const add = talusBars(project)
  const [root, bars] = add.changes
  const invalid = [
    [bars],
    [root],
    [bars, bars],
    [{ ...bars, path: '../bars.json' }],
    [{ ...root, beforeDigest: 'stale' }, bars],
    [root, { ...bars, text: '{' }],
    [{ ...root, text: root.text.replace('bars.json:', 'other.json:') }, bars],
  ]
  for (const changes of invalid) {
    await assert.rejects(model.apply({ baseRevision: 0, source: { changes } }))
    assert.equal(model.source(), source)
  }
  await model.apply({ baseRevision: 0, source: add })
  const after = model.source()
  const changed = read(readModelProjectSync({ packageText: after }))
  assert.equal(model.observe().placements, 200)
  for (const file of project.files.filter((f) => f.path !== project.entry))
    assert.equal(changed.files.find((f) => f.path === file.path)?.text, file.text)
  const remove = { op: 'remove', path: 'bars.json', beforeDigest: changed.digests['bars.json'] }
  await assert.rejects(model.apply({ baseRevision: 1, source: { changes: [remove] } }))
  assert.equal(model.source(), after)
  const dir = await mkdtemp(join(tmpdir(), 'live-project-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const slots = exportSlots(dir)
  await assert.rejects(
    slots.write(
      model,
      { slot: 'talus', format: 'model.package', expected: null, baseRevision: 1 },
      () => {
        throw Error('lost grant')
      },
    ),
  )
  assert.deepEqual(await readdir(dir), [])
  assert.equal(model.source(), after)
  await model.apply({
    baseRevision: 1,
    source: {
      changes: [
        remove,
        {
          op: 'replace',
          path: project.entry,
          beforeDigest: changed.digests[project.entry],
          text: project.files.find((f) => f.path === project.entry)!.text,
        },
      ],
    },
  })
  assert.equal(model.source(), source)
})
test('LC12-14 · domain packages are detached from the editor and live input', () => {
  const original = createLiveUI()
  const saved = encodeLiveSource(original, { format: 'ui.package' })
  original.close()
  const restored = createLiveUI('paired', JSON.parse(saved.text))
  assert.deepEqual(restored.observe().meters, [75, 75, 10])
  restored.close()
})
