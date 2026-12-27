import assert from 'node:assert/strict'
import { openPurchasePlan } from '../../examples/interface-intent/plan-editor.ts'
import { Editor } from '../../packages/editor/src/model/editor.ts'
import { defineWorkspace } from '../../packages/editor/src/model/workspace.ts'
import { planDrafts, planPanel } from '../../packages/editor/src/panels/plan-review.ts'
import { defineWorld } from '../../packages/engine/src/world.ts'
import world from '../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import workspace from '../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

/** One independent 04A input. Count the real host generator even when it repeats an identical plan. */
export function panelSample({ beforeMove, afterSubmit } = {}) {
  const editor = new Editor(defineWorkspace(workspace), defineWorld(world), async () => {})
  const panel = editor.addTool(planPanel.id, [0, 0])
  assert.ok(panel.ok)
  const { source, host, counter } = openPurchasePlan()
  const [draft] = planDrafts(editor.instances, panel.value, () => ({
    sources: [source],
    close: () => counter.close(),
  }))
  try {
    assert.ok(draft.approve())
    const original = draft.view().review
    assert.deepEqual(
      [original.intent, original.plan, original.selected.action, original.selected.value],
      ['I7', 'P2', 'buy', 2],
    )
    let previous = host.generations()
    function observe() {
      const { intent, review, approved } = draft.view()
      const generations = host.generations()
      const result = {
        layout: editor.layoutRevision,
        intent: intent.revision,
        plan: review.planRevision,
        quantity: intent.arguments.quantity,
        approved,
        generations,
        delta: generations - previous,
      }
      previous = generations
      return result
    }
    const initial = observe()
    assert.deepEqual([initial.intent, initial.plan, initial.approved], [3, 1, true])
    assert.ok(initial.generations > 0)
    const moves = []
    beforeMove?.()
    for (let i = 1; i <= 8; i++) {
      const position = [8 * i, 8]
      assert.ok(editor.layout([{ kind: 'place', id: panel.value, position }]).ok)
      const layout = editor.workspace.layout
      assert.equal(layout.kind, 'canvas')
      const tile = layout.children.find((c) => c.content.ref === panel.value)
      assert.deepEqual(tile.position, position)
      const state = observe()
      assert.deepEqual(
        [state.layout, state.intent, state.plan, state.quantity, state.approved],
        [initial.layout + i, 3, 1, 2, true],
      )
      moves.push({ position: tile.position, ...state })
    }
    assert.ok(draft.change('quantity', 1))
    assert.ok(draft.apply())
    const edit = observe()
    assert.deepEqual(
      [edit.layout, edit.intent, edit.plan, edit.quantity, edit.approved],
      [initial.layout + 8, 4, 2, 1, false],
    )
    const stale = host.submit('helper', 'R1', original)
    afterSubmit?.()
    assert.equal(stale, 'conflict')
    const { requests, reserved, spent } = host.read()
    assert.deepEqual(
      [requests, reserved.coin, spent.coin, counter.state().cash, counter.outputs],
      [0, 0, 0, 20, []],
    )
    return {
      initial,
      moves,
      edit,
      stale,
      requests,
      reserved,
      spent,
      moveGenerations: moves.reduce((n, step) => n + step.delta, 0),
      editGenerations: edit.delta,
    }
  } finally {
    editor.instances.dispose()
  }
}

if (import.meta.main) console.log(JSON.stringify(panelSample()))
