import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { defineTool, registerProjectTools, type ProjectTools } from '../src/panels/project'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = (tools?: ProjectTools) =>
  new Editor(
    defineWorkspace(reference),
    defineWorld(source),
    async () => {},
    undefined,
    undefined,
    tools,
  )
const counter = defineTool({
  id: 'counter',
  title: '계수기',
  properties: [{ id: 'count', type: 'number', min: 0 }],
  component: ({ properties }) => String(properties.count ?? 0),
})
test('host tools are local, versioned and use normal validated panel instances', () => {
  const second = defineTool({ id: 'counter', title: '계수기 2', version: 2, component: () => null })
  const tools = registerProjectTools([counter, second])
  assert.equal(tools.get('counter'), second)
  assert.throws(() => registerProjectTools([counter, counter]))
  assert.throws(() =>
    registerProjectTools([defineTool({ id: 'viewport', title: '충돌', component: () => null })]),
  )
  const editor = setup(tools)
  const other = setup()
  assert.equal(other.addTool('counter').ok, false)
  assert.ok(editor.addTool('counter', [40, 20], 'first', 1).ok)
  assert.equal(tools.resolve(editor.definition('first')), counter)
  assert.ok(editor.configurePanel('first', { count: 4 }).ok)
  assert.ok(editor.layout([{ kind: 'duplicate', id: 'first', as: 'copy' }]).ok)
  assert.equal(editor.configurePanel('copy', { count: -1 }).ok, false)
  assert.ok(editor.configurePanel('copy', { count: 8 }).ok)
  assert.equal(editor.propertiesOf('first').count, 4)
  const data = JSON.parse(JSON.stringify(editor.exportLayout()))
  assert.equal(data.notes.definitions[0].renderer, 'controls')
  assert.ok(other.openLayout(data).ok)
  assert.equal(other.projectTools, undefined)
  const reopened = setup(tools)
  assert.ok(reopened.openLayout(data).ok)
  assert.equal(tools.resolve(reopened.definition('copy')), counter)
  assert.equal(reopened.propertiesOf('copy').count, 8)
  data.notes.definitions[0].title = '충돌'
  assert.equal(reopened.openLayout(data).ok, false)
  data.notes.definitions[0].renderer = 'counter'
  assert.equal(other.openLayout(data).ok, false)
  assert.equal(reopened.propertiesOf('copy').count, 8)
})

import { projectDesk, restoreProjectDesk, ProjectWorkspace } from '../src/project'

test('embedded workspace shares layout changes, history and v2 packages with the editor', () => {
  const tools = registerProjectTools([counter])
  const desk = projectDesk('custom', tools, [{ id: 'sample', kind: 'counter', position: [0, 0] }])
  const ws = new ProjectWorkspace(tools, desk)
  const copy = ws.duplicate('sample', [40, 44], [320, 200])
  ws.configure(copy, { count: 3 })
  ws.layout([{ kind: 'place', id: copy, position: [496, 0] }])
  assert.deepEqual(ws.canvas.children[1].position, [496, 0])
  ws.travel('undo')
  assert.deepEqual(ws.canvas.children[1].position, [40, 44])
  ws.travel('redo')
  ws.layout([{ kind: 'close', id: 'sample' }])
  assert.throws(() => ws.configure(copy, { count: -1 }))
  assert.throws(() => ws.layout([{ kind: 'close', id: copy }]))
  const saved = JSON.parse(JSON.stringify(ws.exportLayout()))
  assert.equal(saved.kind, 'everlight.editor')
  assert.equal(saved.version, 2)
  assert.throws(() => restoreProjectDesk(tools, 'other', saved))
  assert.throws(() => restoreProjectDesk(registerProjectTools([]), 'custom', saved))
  assert.deepEqual(restoreProjectDesk(tools, 'custom', saved), ws.read())
  const e = new Editor(
    ws.read().workspace,
    defineWorld(source),
    async () => {},
    undefined,
    ws.read().notes,
    tools,
  )
  assert.equal(e.propertiesOf(copy).count, 3)
  assert.deepEqual(e.exportLayout(), saved)
  ws.reset()
  assert.equal(ws.add('counter', [10, 20]), copy)
  assert.deepEqual(ws.read().notes.tools.at(-1)?.properties, undefined)
})
