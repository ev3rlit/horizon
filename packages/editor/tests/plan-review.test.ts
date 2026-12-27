import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openPlanExamples } from '../../../examples/interface-intent/plan-editor.ts'
import { defineWorld } from '../../engine/src/world'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { planDrafts, planPanel } from '../src/panels/plan-review'
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import workspace from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

function panel(editor: Editor) {
  const added = editor.addTool(planPanel.id)
  assert.ok(added.ok)
  assert.equal(editor.kind(added.value), 'plan-review')
  const [coast, shop] = planDrafts(editor.instances, added.value, openPlanExamples)
  return { id: added.value, coast, shop }
}
function open() {
  return new Editor(defineWorkspace(workspace), defineWorld(world), async () => {})
}

test('P3-A · two real editor panels share the intent, not the draft, and require explicit refresh after conflict', (t) => {
  const e = open()
  t.after(() => e.instances.dispose())
  const first = panel(e)
  const second = panel(e)
  assert.ok(first.coast.change('targetRegion', 'east-coast'))
  assert.ok(first.coast.change('entityBudget', 8000))
  assert.equal(first.coast.view()?.changed.length, 2)
  assert.equal(first.coast.approve(), false)
  assert.equal(second.coast.view()?.changed.length, 0)
  assert.ok(second.coast.change('entityBudget', 9000))
  assert.ok(second.coast.apply())
  assert.ok(first.coast.view()?.stale)
  assert.equal(first.coast.apply(), false)
  first.coast.refresh()
  assert.equal(first.coast.view()?.intent.arguments.entityBudget, 9000)
  assert.equal(first.coast.view()?.changed.length, 0)
  assert.ok(first.coast.change('targetRegion', 'east-coast'))
  assert.ok(first.coast.change('entityBudget', 8000))
  assert.ok(first.coast.apply())
  second.coast.refresh()
  assert.equal(second.coast.view()?.intent.revision, 5)
  assert.equal(second.coast.view()?.approved, false)
  assert.equal(e.game.revision, 0)
})

test('P3-A · eight panel moves preserve consent, editing the quantity retires it, closing a panel cannot reset spend', async (t) => {
  const e = open()
  t.after(() => e.instances.dispose())
  const { id, shop } = panel(e)
  assert.ok(shop.approve())
  for (let i = 1; i <= 8; i++) {
    assert.ok(e.layout([{ kind: 'place', id, position: [8 * i, 8] }]).ok)
    const view = shop.view()!
    assert.deepEqual([view.intent.revision, view.review?.planRevision, view.approved], [3, 1, true])
  }
  assert.ok(shop.change('quantity', 1))
  assert.ok(shop.apply())
  assert.equal(shop.view()?.approved, false)
  assert.equal(await shop.execute(), 'denied')
  assert.ok(shop.approve())
  assert.equal(await shop.execute(), 'applied')
  assert.equal(shop.view()?.spent.coin, 4)
  assert.ok(e.layout([{ kind: 'close', id }]).ok)
  assert.equal(shop.view(), undefined)
  const next = panel(e).shop.view()!
  assert.deepEqual([next.intent.revision, next.remaining, next.spent.coin], [4, 0, 4])
  assert.ok(!JSON.stringify(e.exportLayout()).includes('cash.debit'))
  assert.equal(e.game.revision, 0)
})
