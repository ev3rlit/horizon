import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EngineFault } from 'everlight-engine/result'
import { defineWorld } from '../../engine/src/world'
import { Editor } from '../src/model/editor'
import { openPackage, savePackage, saveV1 } from '../src/model/package'
import { capture, resumeDesk } from '../src/model/personal'
import { boundSource } from '../src/model/registry'
import { defineWorkspace } from '../src/model/workspace'
import { parseProject, projectText } from '../src/panels/library'
import { registerProjectTools } from '../src/project'
import { source, take } from './bound-sample'
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const panel = source('reader', 2)
const project = registerProjectTools([], [], [panel])
const path = layout.documents.world
const explorer = { expanded: [], hidden: false, width: 275 }
const editor = (tools?: typeof project) =>
  new Editor(
    defineWorkspace(layout),
    defineWorld(world),
    async () => {
      assert.fail('restoring a layout must not install a world')
    },
    undefined,
    undefined,
    tools,
  )

const rejected = (code: string) => (error: unknown) =>
  error instanceof EngineFault && error.data.code === code

function roundTrip(e: Editor, version: 1 | 2 | 3) {
  const saved = e.exportLayout()
  assert.equal(saved.version, version)
  const disk = JSON.parse(JSON.stringify(saved))
  assert.deepEqual(savePackage(openPackage(disk)), saved)
  if (version === 3) {
    assert.throws(() => saveV1(e))
    const code = e.workspace.version === 2 ? 'package.loss' : 'package.version'
    for (const downgrade of [1, 2])
      assert.throws(() => openPackage({ ...disk, version: downgrade }), rejected(code))
  }
  return disk
}

test('PX05 blank sheets and independent panels each require v3, including when both are present', () => {
  for (const tools of [undefined, project]) {
    const e = editor(tools)
    const original = roundTrip(e, tools ? 3 : 1)
    take(e.tab({ kind: 'new', at: e.activeTab.id }))
    const empty = roundTrip(e, 3)
    assert.equal(empty.workspace.version, 2)
    assert.deepEqual(empty.notes.boundPanels, tools ? [panel] : undefined)
    const id = take(e.addTool('plan-review'))
    const filled = roundTrip(e, tools ? 3 : 2)
    assert.equal(filled.workspace.version, 1)
    if (!tools) assert.throws(() => openPackage({ ...filled, version: 3 }), rejected('package.version'))
    take(e.layout([{ kind: 'close', id }]))
    assert.deepEqual(roundTrip(e, 3), empty)
    take(e.openLayout(original))
    assert.deepEqual(e.exportLayout(), original)
  }
})

test('PX05 a project-backed placement beside a blank tab survives standalone and personal restore', () => {
  const e = editor(project)
  const id = take(e.addTool(panel.id, undefined, 'pinned-reader', panel.version))
  take(e.configurePanel(id, { view: 'view', target: 'Corona' }))
  take(e.tab({ kind: 'new', at: e.activeTab.id }))
  const saved = roundTrip(e, 3)
  assert.equal(saved.workspace.version, 2)
  const fresh = editor()
  take(fresh.openLayout(saved))
  assert.deepEqual(boundSource(fresh.definition(id)), panel)
  assert.deepEqual(fresh.propertiesOf(id), { view: 'view', target: 'Corona' })
  const published = parseProject(projectText('boreal', path, e.notes), 'boreal')
  const profile = JSON.parse(JSON.stringify(capture(e, path, explorer, published)))
  assert.equal(profile.layout.version, 3)
  assert.ok(!Object.hasOwn(profile.layout.notes, 'boundPanels'))
  assert.throws(() => resumeDesk(profile, path, []))
  const restored = resumeDesk(profile, path, [], published)
  assert.equal(restored.activeTab, e.activeTab.id)
  assert.deepEqual(restored.desk.workspace, saved.workspace)
  assert.deepEqual(restored.desk.notes, { ...profile.layout.notes, boundPanels: [panel] })
  assert.equal(savePackage(restored.desk).version, 3)
  profile.layout.version = 2
  assert.throws(() => resumeDesk(profile, path, [], published), rejected('package.loss'))
})

test('PX05 a valid v2 profile can acquire definitions published after it was saved', () => {
  const e = editor()
  take(e.addTool('plan-review'))
  const before = roundTrip(e, 2)
  const profile = capture(e, path, explorer)
  const published = parseProject(projectText('boreal', path, { boundPanels: [panel] }), 'boreal')
  const restored = resumeDesk(profile, path, [], published)
  assert.deepEqual(restored.desk.workspace, e.workspace)
  assert.deepEqual(restored.desk.notes.boundPanels, [panel])
  assert.equal(savePackage(restored.desk).version, 3)
  assert.deepEqual(profile.layout, before)
  // Published versions may be added to the restored desk, but cannot excuse
  // a bound declaration smuggled into an on-disk v2 layout.
  before.notes.boundPanels = [panel]
  assert.throws(
    () => resumeDesk({ ...profile, layout: before }, path, [], published),
    rejected('package.version'),
  )
})
