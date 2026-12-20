import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capture, resumeDesk, missingPins, starter } from '../../src/model/personal.ts'
import { harness } from './harness.mjs'
import { forest, control } from './fixture.mjs'
test('remember only editor layout and UI state, never the editable world, path authority or pending inputs', async (t) => {
  const { projects, editor } = await harness(t)
  projects.updateExplorer({ expanded: ['', 'worlds', 'missing', 'worlds'], hidden: true, width: 270 })
  const folder = projects.folder
  assert.ok(editor.tab({ kind: 'new', at: editor.activeTab.id }).ok)
  editor.input('pinned', 'height', '514')
  const state = capture(editor, forest, folder.explorer)
  assert.deepEqual(Object.keys(state).sort(), ['activeTab', 'explorer', 'layout', 'path', 'selections'])
  assert.ok(!JSON.stringify(state).includes(folder.session))
  assert.ok(!JSON.stringify(state).includes(projects.file.documentId))
  assert.ok(!JSON.stringify(state).includes('architecture'))
  state.selections['wrong/scope'] = 'forged'
  const hidden = resumeDesk(state, forest, folder.entries)
  assert.deepEqual(hidden.desk.workspace, editor.workspace)
  assert.deepEqual(hidden.desk.notes, editor.notes)
  assert.deepEqual(hidden.selections, { ...editor.selections })
  assert.deepEqual(hidden.explorer, { expanded: ['', 'worlds'], width: 270, hidden: true })
  assert.equal(hidden.activeTab, editor.activeTab.id)
})
test('never apply settings to a different document, hidden tab, malformed layout or invalid width', async (t) => {
  const { projects, editor } = await harness(t)
  const { explorer, entries } = projects.folder
  const state = capture(editor, forest, explorer)
  for (const input of [
    { ...state, path: control },
    { ...state, layout: { ...state.layout, documents: { world: control } } },
    { ...state, layout: { ...state.layout, documents: { world: forest, other: 'hidden' } } },
    { ...state, layout: { kind: 'not-an-editor' } },
    { ...state, activeTab: 'missing' },
    { ...state, explorer: { ...explorer, width: 99 } },
    { ...state, activeTab: '__proto__' },
    { ...state, root: '/other' },
  ])
    assert.throws(() => resumeDesk(input, forest, entries))
})
test('missing pins remain explicit and the default desk has no new fixed target', async (t) => {
  const { editor } = await harness(t)
  const changed = structuredClone(editor.game.world)
  changed.architecture.features = changed.architecture.features.filter((f) => f.id !== 'east-guard')
  assert.deepEqual(missingPins(editor, changed), ['east-guard'])
  assert.equal(editor.target('pinned'), 'east-guard')
  const desk = starter(changed, forest, forest)
  assert.equal(desk.workspace.objects.find((o) => o.id === 'pinned').target.kind, 'selection')
  assert.deepEqual(missingPins(desk, changed), [])
})
