import test from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../src/engine/world'
import original from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import sample from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { Editor } from '../src/model/editor'
import { allSheets, deckOf, scopeOf, visibleSheets, type TabCommand } from '../src/model/canvases'
import { defineWorkspace, refs } from '../src/model/workspace'
import { openPackage, savePackage } from '../src/model/package'

const setup = () =>
  new Editor(defineWorkspace(sample), defineWorld(original), async () =>
    assert.fail('no world installation during tab edits'),
  )
test('a raw CLI layout with a cross-page provider stays one editable composition', () => {
  const e = setup()
  const workspace = defineWorkspace(sample)
  const root = workspace.layout
  assert.ok('kind' in root && root.kind === 'canvas')
  workspace.layout = {
    kind: 'tabs',
    active: 0,
    children: root.children.map((tile) => ({ kind: 'canvas', children: [tile] })),
  }
  const cli = defineWorkspace(workspace)
  assert.ok(e.openLayout(cli).ok)
  assert.deepEqual(e.exportLayout(), cli)
  assert.equal(allSheets(deckOf(e)).length, 1)
  assert.ok(e.layout([{ kind: 'activate', id: 'following' }]).ok)
  assert.equal(e.target('following'), 'west-guard')
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1', side: 'right' }).ok)
  assert.ok(e.tab({ kind: 'close', id: 'canvas-2' }).ok)
  assert.equal(e.workspace.objects.length, 3)
  assert.deepEqual(scopeOf(e, 'canvas-1').objects, cli.objects)
  assert.equal(e.game.revision, 0)
})

test('a canvas copy owns its bookmark and an internal explanation independently', () => {
  const e = setup()
  const spot = { name: '성문', x: 20, y: 44, scale: 1.5 }
  assert.ok(e.annotate({ kind: 'bookmark', spot }).ok)
  assert.ok(e.annotate({ kind: 'explain', from: 'pinned', to: 'view', label: '비교' }).ok)
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1', copy: true }).ok)
  assert.deepEqual(e.notes.bookmarks, [spot, { ...spot, canvas: 'canvas-2' }])
  const ids = refs(e.activeTab.layout)
  assert.ok(ids.includes(e.notes.links[1].from) && ids.includes(e.notes.links[1].to))
  assert.ok(e.annotate({ kind: 'forget', canvas: 'canvas-2', name: spot.name }).ok)
  assert.deepEqual(e.notes.bookmarks, [spot])
  assert.ok(e.travelLayout('undo').ok)
  assert.ok(e.tab({ kind: 'close', id: 'canvas-1' }).ok)
  assert.deepEqual(e.notes.bookmarks, [{ ...spot, canvas: 'canvas-2' }])
  assert.equal(e.notes.links.length, 1)
})

test('seeded tab edits preserve references, saved state, history and game identity at every step', () => {
  const e = setup()
  const game = e.game
  let seed = 0x82b4ee
  const next = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed * n) / 0x100000000)
  }
  const pick = <T>(items: readonly T[]) => items[next(items.length)]
  let failures = 0
  for (let i = 0; i < 320; i++) {
    const previous = e.exportLayout(),
      saved = JSON.stringify(previous)
    const pages = allSheets(deckOf(e))
    const source = pick(pages),
      id = source.id,
      other = pages.filter((t) => t.id !== id)
    const before = e.layoutRevision
    const action = (): TabCommand => {
      if (i % 13 === 0) return { kind: 'move', id, to: 'missing', side: 'after' }
      if (pages.length === 1) return { kind: 'new', at: id }
      switch (next(9)) {
        case 0:
          return { kind: 'select', id }
        case 1:
          return { kind: 'rename', id, title: '렌즈 ' + i }
        case 2:
          return { kind: 'join', id }
        case 3:
          return { kind: 'close', id }
        case 4:
        case 5:
          if (pages.length >= 12) return { kind: 'close', id }
          return {
            kind: 'new',
            at: id,
            copy: next(2) === 1,
            side: pick(['right', 'bottom', undefined] as const),
          }
        default:
          return {
            kind: 'move',
            id,
            to: pick(other).id,
            side: pick(['after', 'before', 'left', 'right', 'top', 'bottom'] as const),
          }
      }
    }
    const cmd = action()
    const result = e.tab(cmd)
    const trace = JSON.stringify({ seed, i, cmd })
    assert.equal(JSON.stringify(previous), saved, trace)
    if (i % 13 === 0) {
      assert.ok(!result.ok, trace)
      failures++
      assert.equal(e.layoutRevision, before, trace)
      assert.deepEqual(e.exportLayout(), previous, trace)
    } else {
      assert.ok(result.ok, trace)
      if (cmd.kind === 'move' || cmd.kind === 'rename' || cmd.kind === 'select' || cmd.kind === 'join')
        assert.deepEqual(
          e.workspace.objects,
          'workspace' in previous ? previous.workspace.objects : previous.objects,
          trace,
        )
    }
    const all = refs(e.workspace.layout)
    assert.deepEqual(all.sort(), e.workspace.objects.map((t) => t.id).sort(), trace)
    assert.equal(new Set(all).size, all.length, trace)
    assert.ok(
      visibleSheets(deckOf(e)).some((t) => t.id === e.activeTab.id),
      trace,
    )
    assert.deepEqual(defineWorkspace(e.workspace), e.workspace, trace)
    const packaged = e.exportLayout()
    assert.deepEqual(savePackage(openPackage(JSON.parse(JSON.stringify(packaged)))), packaged, trace)
    if (result.ok && cmd.kind !== 'select' && e.layoutRevision !== before && i % 7 === 0) {
      assert.ok(e.travelLayout('undo').ok, trace)
      assert.deepEqual(e.exportLayout(), previous, trace)
      assert.ok(e.travelLayout('redo').ok, trace)
      assert.deepEqual(e.exportLayout(), packaged, trace)
    }
    assert.equal(e.game, game, trace)
  }
  assert.equal(failures, 25)
})
