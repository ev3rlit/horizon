import { test } from 'node:test'
import assert from 'node:assert/strict'
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { defineWorld } from '../../../src/engine/world'
import { checkpoint } from '../src/model/changes'
import { defineWorkspace, arrange } from '../src/model/workspace'
import { Editor } from '../src/model/editor'

test('export reminders track composition, not tab navigation or transient selections', () => {
  const e = new Editor(defineWorkspace(initial), defineWorld(source), async () => {})
  const first = checkpoint(e)
  assert.ok(e.layout([arrange(e.workspace, 'tabs')]).ok)
  assert.notDeepEqual(checkpoint(e), first)
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1' }).ok)
  const composition = checkpoint(e)
  const stored = e.exportLayout()
  e.tab({ kind: 'select', id: 'canvas-1' })
  assert.ok(e.layout([{ kind: 'activate', id: 'following' }]).ok)
  e.select('scene', 'east-guard')
  assert.deepEqual(checkpoint(e), composition)
  assert.notDeepEqual(e.exportLayout(), stored)
  assert.ok(e.tab({ kind: 'rename', id: 'canvas-1', title: '현장' }).ok)
  assert.notDeepEqual(checkpoint(e), composition)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(checkpoint(e), composition)
  e.annotate({ kind: 'bookmark', spot: { name: '입구', x: 0, y: 0, scale: 1 } })
  assert.notDeepEqual(checkpoint(e), composition)
})
