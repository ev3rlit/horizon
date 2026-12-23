import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineTool, registerProjectTools } from '../../src/project.ts'
import { harness } from './harness.mjs'
import { forest, control, manifest } from './fixture.mjs'

test('only a matching host project and document receive the registered renderer', async (t) => {
  const tools = registerProjectTools([
    defineTool({ id: 'weather', title: '기상', component: () => null }),
  ])
  const { projects, editor } = await harness(t, {
    toolsForProject: (id, path) => (id === manifest.id && path === forest ? tools : undefined),
  })
  assert.equal(editor.projectTools, tools)
  assert.ok(editor.notes.definitions.some((d) => d.id === 'weather'))
  await projects.open(control)
  assert.notEqual(projects.editor, editor)
  assert.equal(projects.editor.projectTools, undefined)
  assert.equal(projects.editor.addTool('weather').ok, false)
})
