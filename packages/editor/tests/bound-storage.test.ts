import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { defineWorld } from '../../engine/src/world'
import { writePanelKit, registerProjectTools, readKit, exportKit } from '../src/project'
import { Editor } from '../src/model/editor'
import { declarePanel, boundSource, registryFor } from '../src/model/registry'
import { defineWorkspace } from '../src/model/workspace'
import { emptyNotes, saveV1, savePackage, openPackage } from '../src/model/package'
import { importPlan } from '../src/model/imports'
import { capture, resumeDesk } from '../src/model/personal'
import { captureSheet, launchSheet } from '../src/panels/sheets'
import { planImport, reviewKit, selectKit, projectText, parseProject } from '../src/panels/library'
import { source, take } from './bound-sample'
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const a = source(),
  b = source(a.id, 2)
const setup = (tools?: ReturnType<typeof registerProjectTools>) =>
  new Editor(defineWorkspace(reference), defineWorld(world), async () => {}, undefined, undefined, tools)
const fromKit = JSON.parse(take(writePanelKit([a, b])))
const id = 'probe'
test('PX05 project entry and portable kit preserve exact versions without exposing an executable tool', async () => {
  const tools = registerProjectTools([], [], [a, b])
  assert.throws(() => tools.get(a.id))
  const e = setup(tools)
  assert.deepEqual(exportKit(e.notes), fromKit)
  assert.deepEqual(readKit(parse(stringify(fromKit))), fromKit)
  assert.deepEqual(selectKit(e.notes, 'panel:' + a.id + '@2').boundPanels, [b])
  take(e.addTool(a.id, undefined, id, 1))
  const def = e.definition(id)
  assert.equal(def.renderer, 'bound')
  assert.deepEqual(boundSource(def), a)
  assert.ok(!def.capabilities.includes('run'))
  assert.deepEqual(
    def.inputs.map((p) => p.id),
    ['target', 'feature'],
  )
  assert.equal(e.workspace.objects.find((t) => t.id === id)?.kind, 'inspector')
  const other = setup()
  const proposed = planImport(reviewKit(other.notes, other.game, fromKit), {})
  take(await other.publishLibrary(proposed))
  const revision = other.layoutRevision
  let writes = 0
  other.writeLibrary = async () => {
    writes++
  }
  take(await other.publishLibrary(planImport(reviewKit(other.notes, other.game, fromKit), {})))
  assert.equal(other.layoutRevision, revision)
  assert.equal(writes, 0)
  assert.deepEqual(registryFor(other.notes).get(a.id, 1), def)
  assert.ok(Object.isFrozen(boundSource(def)?.plan))
})
test('PX05 schema limits, reserved IDs, collisions and malformed source reject all changes', async () => {
  const e = setup(registerProjectTools([], [], [a]))
  const before = e.exportLayout()
  const ordinary = declarePanel({ id: a.id, title: a.title, version: 1, renderer: 'controls' })
  assert.throws(() => registerProjectTools([], [ordinary], [a]))
  assert.throws(() => registerProjectTools([], [], [source('inspector', 2)]))
  assert.throws(() => reviewKit(e.notes, e.game, exportKit({ definitions: [ordinary] })))
  assert.throws(() => readKit({ ...fromKit, panels: [ordinary] }))
  assert.throws(() => readKit({ ...fromKit, version: 1 }))
  assert.throws(() => readKit({ ...fromKit, boundPanels: [] }))
  assert.throws(() =>
    readKit({ ...fromKit, boundPanels: [a, { ...b, adapter: { id: 'inspector', version: 1 } }] }),
  )
  assert.throws(() => reviewKit(e.notes, e.game, { ...fromKit, boundPanels: [source(a.id, 1, '다름')] }))
  assert.throws(() =>
    readKit({
      ...fromKit,
      panels: Array.from({ length: 255 }, (_, i) => ({ ...ordinary, id: 'p' + i })),
    }),
  )
  assert.throws(() => openPackage({ ...before, version: 2 }))
  assert.throws(() =>
    openPackage({ kind: 'everlight.editor', version: 3, workspace: e.workspace, notes: emptyNotes() }),
  )
  assert.throws(() => saveV1(e))
  let writes = 0
  e.writeLibrary = async () => {
    writes++
  }
  assert.equal((await e.publishLibrary({ boundPanels: [b, { ...b, id: 'invalid' }] })).ok, false)
  assert.equal(writes, 0)
  assert.deepEqual(e.exportLayout(), before)
})
test('PX05 standalone and personal layouts resolve source before placements and retain version and settings', () => {
  const e = setup(registerProjectTools([], [], [a, b]))
  take(e.addTool(a.id, undefined, id, 1))
  take(e.configurePanel(id, { view: 'view', target: 'Corona' }))
  const layout = JSON.parse(JSON.stringify(e.exportLayout()))
  assert.equal(layout.version, 3)
  const fresh = setup()
  take(fresh.openLayout(layout))
  assert.deepEqual(boundSource(fresh.definition(id)), a)
  assert.deepEqual(fresh.propertiesOf(id), { view: 'view', target: 'Corona' })
  const path = e.workspace.documents.world
  const text = projectText('one', path, e.notes)
  const project = parseProject(text, 'one')
  assert.equal(project.version, 2)
  assert.equal(project.library.version, 2)
  assert.throws(() => parseProject(text, 'two'))
  assert.throws(() => parseProject(JSON.stringify({ ...project, version: 1 }), 'one'))
  assert.throws(() => projectText('one', path, { boundPanels: [b] }, project))
  const profile = capture(e, path, { expanded: [], hidden: false, width: 275 }, project)
  assert.ok(!JSON.stringify(profile).includes('everlight.panel'))
  assert.throws(() => resumeDesk(profile, path, []))
  const restored = resumeDesk(profile, path, [], project)
  assert.deepEqual(restored.desk.notes.tools, e.notes.tools)
  assert.deepEqual(restored.desk.notes.boundPanels, [a, b])
  const legacy = setup()
  assert.equal(exportKit(legacy.notes).version, 1)
  assert.equal(parseProject(projectText('legacy', path, legacy.notes), 'legacy').version, 1)
})
test('PX04/05 view references follow prefixed imports, copied sheets and portable canvas instances', () => {
  const e = setup(registerProjectTools([], [], [a]))
  take(e.addTool(a.id, undefined, id))
  take(e.configurePanel(id, { view: 'view' }))
  const desk = take(
    importPlan(setup(), e.exportLayout(), { mode: 'replace', prefix: 'other', pins: {} }),
  )
  assert.equal(desk.notes.tools.find((t) => t.id === 'other-probe')?.properties?.view, 'other-view')
  const initial = e.activeTab.id
  take(e.tab({ kind: 'new', at: initial, copy: true }))
  const copy = e.notes.tools.find((t) => t.kind === a.id && t.id !== id)!
  assert.ok(copy.properties?.view && copy.properties.view !== 'view')
  const snap = captureSheet(e, initial, 'probe-set', '연결')
  const kit = selectKit({ ...e.notes, recipes: [snap.recipe] }, 'canvas:probe-set@1')
  assert.deepEqual(readKit(kit).boundPanels, [a])
  take(e.installLibrary([], [snap.recipe]))
  const launched = launchSheet(e, initial, snap.recipe, snap.targets, e.game.world)
  take(e.openLayout(savePackage(launched.desk)))
  assert.equal(e.propertiesOf(launched.ids.get(id)!).view, launched.ids.get('view'))
  take(e.configurePanel(id, { view: 'absent' }))
  assert.equal(e.propertiesOf(id).view, undefined)
})
