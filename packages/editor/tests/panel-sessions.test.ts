import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { derivePanel, editorPanels, registerProjectTools } from '@everlight/editor/project'
import { defineWorld } from '../../engine/src/world'
import { Scene } from '../src/host/scene'
import { Sessions } from '../src/host/sessions'
import { Editor } from '../src/model/editor'
import { savePackage } from '../src/model/package'
import { defineWorkspace } from '../src/model/workspace'
import { replaceMember } from '../src/panels/sheets'
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

function fixture(t: TestContext, kind: 'ui' | 'play') {
  // No rendered views or worker are needed to exercise real scene/HUD ownership.
  const globals = { React, document: new EventTarget(), cancelAnimationFrame: () => {} }
  const installed = Object.keys(globals).filter((key) => !(key in globalThis))
  for (const key of installed)
    Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(globals, key) })

  t.mock.method(Scene.prototype, 'install', async () => {})
  const first = derivePanel(editorPanels[kind], { id: 'team-' + kind, title: '개인 도구' })
  const second = derivePanel(first, { id: first.id, title: first.title, version: 2 })
  const editor = new Editor(
    defineWorkspace(layout),
    defineWorld(world),
    async () => {},
    undefined,
    undefined,
    registerProjectTools([], [first, second]),
  )
  const main = new Scene({
    update: () => {},
    error: (error) => {
      throw error
    },
    select: () => {},
  })
  const sessions = new Sessions(editor, main)
  t.after(async () => {
    try {
      await sessions.dispose()
      await main.dispose()
    } finally {
      for (const name of installed) Reflect.deleteProperty(globalThis, name)
    }
  })
  const id = 'panel'
  assert.ok(editor.addTool(kind, undefined, id).ok)
  sessions.sync()
  function replace(panel: typeof first) {
    const result = editor.openLayout(savePackage(replaceMember(editor, id, panel)))
    sessions.sync()
    return result
  }
  return { id, editor, sessions, main, first, second, replace }
}

test('moving a UI preserves its HUD, while replacing its definition or version binds a fresh tracked document', (t) => {
  const { id, editor, sessions, main, first, second, replace } = fixture(t, 'ui')
  const original = sessions.preview(id)
  assert.ok(editor.tab({ kind: 'transfer', tool: id, pin: 'unselected' }).ok)
  sessions.sync()
  assert.equal(sessions.preview(id), original)
  assert.ok(replace(first).ok)
  const team = sessions.preview(id)
  assert.notEqual(team, original)
  assert.equal(team.file, editor.widget(id))
  assert.ok(replace(second).ok)
  const revised = sessions.preview(id)
  assert.notEqual(revised, team)
  assert.equal(revised.file, editor.widget(id))
  assert.equal(main.metrics().subscriptions, 2)
  const tree = JSON.parse(JSON.stringify(revised.file.current.tree).replace('구름량', '운량'))
  assert.ok(revised.file.commit(0, tree).ok)
  assert.ok(editor.hasPending(id))
  assert.equal(editor.unsavedWidgets, 1)
  assert.ok(!replace(first).ok)
  assert.equal(sessions.preview(id), revised)
  revised.file.markExported()
  assert.ok(replace(editorPanels.ui).ok)
  assert.equal(main.metrics().subscriptions, 1)
})

test('independent play keeps the initial world across moves, resetting both live and parked versions on replacement', async (t) => {
  const { id, editor, sessions, first, second, replace } = fixture(t, 'play')
  const original = sessions.player(id)
  assert.ok(editor.tab({ kind: 'transfer', tool: id }).ok)
  sessions.sync()
  assert.equal(sessions.player(id), original)
  assert.ok(
    (
      await editor.edit([
        {
          kind: 'parameter',
          document: 'world',
          revision: 0,
          path: 'environment.clouds',
          unit: 'normalized',
          value: 0.82,
        },
      ])
    ).ok,
  )
  assert.equal(original.baseline.revision, 0)
  assert.ok(replace(first).ok)
  assert.equal(sessions.metrics().live.length, 0)
  const team = sessions.player(id)
  assert.notEqual(team, original)
  assert.equal(team.baseline.revision, 1)
  assert.ok(replace(second).ok)
  assert.equal(sessions.metrics().live.length, 0)
  assert.ok(
    (
      await editor.edit([
        {
          kind: 'parameter',
          document: 'world',
          revision: 1,
          path: 'environment.clouds',
          unit: 'normalized',
          value: 0.35,
        },
      ])
    ).ok,
  )
  assert.ok(replace(editorPanels.play).ok)
  assert.equal(sessions.player(id).baseline.revision, 2)
  await sessions.dispose()
  assert.equal(sessions.metrics().disposed, 3)
  assert.equal(sessions.metrics().live.length, 0)
})
