import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chmod } from 'node:fs/promises'
import { harness } from './harness.mjs'
import { control, forest } from './fixture.mjs'
import { source, take } from '../bound-sample.ts'
import { registerProjectTools } from '../../src/panels/project.ts'
import { boundSource } from '../../src/model/registry.ts'
import { projectText } from '../../src/panels/library.ts'

const file = 'everlight.authoring.json'
const first = source(),
  second = source(first.id, 2)

test('PX05 opening a project merges project tools, published sources and preserves published versions', async (t) => {
  const pinned = source('profile-tool')
  const { editor, f, projects } = await harness(t, {
    prepare: async (f) => {
      await f.write(file, projectText('forest-lab', forest, { boundPanels: [first] }))
    },
    toolsForProject: () => registerProjectTools([], [], [pinned]),
  })
  assert.deepEqual(editor.notes.boundPanels, [pinned, first])
  take(editor.addTool(first.id, undefined, 'reader', 1))
  take(await editor.publishLibrary({ boundPanels: [second] }))
  const saved = JSON.parse(await f.read(file))
  assert.equal(saved.version, 2)
  assert.deepEqual(saved.library.boundPanels, [pinned, first, second])
  assert.deepEqual(boundSource(editor.definition('reader')), first)
  const stop = editor.subscribe(() => {
    if (projects.prompt) void projects.answer(true)
  })
  t.after(stop)
  await projects.open(control)
  assert.equal(projects.file.path, control)
  assert.deepEqual(projects.editor.notes.boundPanels, [pinned, first, second])
  assert.equal(
    projects.editor.notes.tools.some((t) => t.id === 'reader'),
    false,
  )
  assert.deepEqual(await f.read(forest), f.bytes[forest])
})
test('PX05 invalid schema, oversized, locked and externally modified authoring files leave registration and disk unchanged', async (t) => {
  const { host, editor, projects, f } = await harness(t)
  take(await editor.publishLibrary({ boundPanels: [first] }))
  const before = await f.read(file)
  const layout = editor.exportLayout()
  const rev = editor.layoutRevision
  const cmd = {
    kind: 'publish-library',
    session: projects.folder.session,
    documentId: projects.file.documentId,
    expected: projects.folder.stamp,
  }
  const bad = JSON.parse(before)
  bad.library.boundPanels[0].renderer = 'controls'
  for (const [text, code] of [
    [JSON.stringify(bad), 'project.library'],
    [' '.repeat(4 * 1024 * 1024 + 1), 'project.limit'],
  ]) {
    const result = await host.run({ ...cmd, text })
    assert.equal(result.error.code, code)
    assert.deepEqual(await f.read(file), before)
  }
  await chmod(f.path(file), 0o444)
  assert.equal((await editor.publishLibrary({ boundPanels: [second] })).error.code, 'project.readonly')
  assert.deepEqual(await f.read(file), before)
  await chmod(f.path(file), 0o600)
  const modified = before.toString() + '\n'
  await f.write(file, modified)
  assert.equal((await editor.publishLibrary({ boundPanels: [second] })).error.code, 'project.conflict')
  assert.equal((await f.read(file)).toString(), modified)
  assert.deepEqual(editor.exportLayout(), layout)
  assert.equal(editor.layoutRevision, rev)
})
