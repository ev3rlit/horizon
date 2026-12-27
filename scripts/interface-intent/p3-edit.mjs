// P3-A baseline. Each section uses an independent entry point.
import assert from 'node:assert/strict'
import { editIntentArguments } from 'everlight-engine/interface'
import { Editor } from '../../packages/editor/src/model/editor.ts'
import { defineWorkspace } from '../../packages/editor/src/model/workspace.ts'
import { defineWorld } from '../../packages/engine/src/world.ts'
import { openLiveExample } from '../../examples/interface-intent/live.ts'
import world from '../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import workspace from '../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}

function denied(result, code, path) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
  if (path) assert.deepEqual(result.error.path, path)
  return result.error.code
}

async function editor() {
  const e = new Editor(defineWorkspace(workspace), defineWorld(world), async () => {})
  const panel = value(e.addTool('declaration'))
  const state = () => ({
    layout: e.layoutRevision,
    game: e.game.revision,
    height: e.game.world.architecture.features.find((f) => f.id === 'east-guard').height,
  })
  function review() {
    const base = { game: e.game.revision, layout: e.layoutRevision, document: workspace.documents.world }
    const change = {
      kind: 'field',
      document: 'world',
      revision: base.game,
      id: 'east-guard',
      property: 'height',
      unit: 'm',
      value: 510,
    }
    const steps = [{ id: 'east', kind: 'game.edit', change }]
    return value(
      e.review(
        { kind: 'everlight.commands', version: 1, id: 'R', base, steps },
        { game: true, workspace: false },
      ),
    )
  }
  const before = state()
  assert.deepEqual(before, { layout: 1, game: 0, height: 470 })
  const first = review()
  value(e.layout([{ kind: 'place', id: 'view', position: [8, 8] }]))
  const moved = state()
  assert.deepEqual(moved, { ...before, layout: before.layout + 1 })
  const afterMove = denied(await e.applyReview(first), 'revision.conflict', ['base', 'layout'])
  const second = review()
  const replacement = structuredClone(world)
  replacement.architecture.features.find((f) => f.id === 'east-guard').height = 495
  e.text(panel, 'json', JSON.stringify(replacement))
  value(await e.commitText(panel))
  const afterText = denied(await e.applyReview(second), 'revision.conflict', ['base', 'game'])
  const edited = state()
  assert.deepEqual(edited, { ...moved, game: 1, height: 495 })
  const fresh = review()
  value(await e.applyReview(fresh))
  const replay = denied(await e.applyReview(fresh), 'commands.approval')
  assert.deepEqual(state(), { ...edited, game: 2, height: 510 })
  return { before, moved, afterMove, edited, afterText, applied: state(), replay }
}

function coast() {
  const source = { revision: 3, arguments: { targetRegion: 'west-coast', entityBudget: 10000 } }
  const patch = { revision: 3, replace: { targetRegion: 'east-coast', entityBudget: 8000 } }
  const keys = Object.keys(patch.replace)
  const edited = value(editIntentArguments(source, patch, keys))
  assert.deepEqual(edited, { revision: 4, arguments: patch.replace })
  const stale = denied(
    editIntentArguments(edited, { revision: 3, replace: source.arguments }, keys),
    'intent.conflict',
  )
  const partial = denied(editIntentArguments(source, patch, ['targetRegion']), 'intent.target')
  assert.deepEqual(source.arguments, { targetRegion: 'west-coast', entityBudget: 10000 })
  assert.deepEqual(value(editIntentArguments(edited, { ...patch, revision: 4 }, keys)), edited)
  return { source, edited, stale, partial }
}

function quantity(updateOwner) {
  const game = openLiveExample()
  try {
    const { current, approval } = game.order
    const { connection } = game.host.attach('helper')
    game.approve()
    const accepted = approval.read()
    assert.deepEqual(accepted, {
      status: 'accepted',
      requests: 1,
      revision: 3,
      request: 'R1',
      reserved: { coin: 8 },
      spent: { coin: 0 },
    })
    const edited = value(
      editIntentArguments(
        { revision: current.revision, arguments: { quantity: current.value } },
        { revision: 3, replace: { quantity: 1 } },
        ['quantity'],
      ),
    )
    assert.deepEqual(edited, { revision: 4, arguments: { quantity: 1 } })
    // Only the second run explicitly updates the example owner's inspect input.
    if (updateOwner) {
      current.revision = edited.revision
      current.value = edited.arguments.quantity
    }
    const binding = {
      revision: current.revision,
      value: current.value,
      planRevision: current.planRevision,
    }
    assert.deepEqual(binding, {
      revision: updateOwner ? 4 : 3,
      value: updateOwner ? 1 : 2,
      planRevision: 1,
    })
    const beforeCommit = approval.read()
    assert.deepEqual(beforeCommit, accepted)
    const { id, ...helper } = value(connection.call({ op: 'read', id: game.ids.shop, ref: 'R1' }))
    assert.equal(id, game.ids.shop)
    assert.deepEqual(helper, { ref: 'R1', recordRevision: 1, status: 'accepted' })
    game.execute()
    const afterCommit = approval.read()
    assert.deepEqual(afterCommit, {
      ...accepted,
      status: updateOwner ? 'rejected' : 'applied',
      spent: { coin: updateOwner ? 0 : 8 },
      reserved: { coin: 0 },
    })
    const state = game.shop.counter.state()
    assert.deepEqual(
      state,
      updateOwner ? { stock: 8, cash: 20, items: 0 } : { stock: 6, cash: 12, items: 2 },
    )
    return { edited, binding, beforeCommit, helper, afterCommit, state }
  } finally {
    game.close()
  }
}

// Hold the intent, price and quantity fixed. Change only the inspected plan revision.
function planRevision() {
  const game = openLiveExample()
  try {
    const { approval, current, submit } = game.order
    assert.ok(approval.approve('Ada'))
    current.planRevision = 2
    const result = submit('helper', 'R1')
    const retained = approval.read()
    assert.deepEqual(result, { ...retained, status: 'rejected' })
    assert.deepEqual(retained, {
      status: 'approved',
      revision: 3,
      requests: 0,
      reserved: { coin: 0 },
      spent: { coin: 0 },
    })
    // Returning the host to the reviewed input makes the original approval usable again.
    current.planRevision = 1
    const accepted = submit('helper', 'R1')
    assert.equal(accepted.status, 'accepted')
    assert.equal(accepted.reserved.coin, 8)
    current.planRevision = 2
    assert.deepEqual(approval.read(), accepted)
    game.execute()
    const final = approval.read()
    assert.deepEqual(final, {
      ...retained,
      status: 'rejected',
      request: 'R1',
      requests: 1,
    })
    assert.deepEqual(game.shop.counter.state(), { stock: 8, cash: 20, items: 0 })
    return { submitAt2: result.status, retained, acceptedAt1: accepted, commitAt2: final }
  } finally {
    game.close()
  }
}

console.log(
  JSON.stringify({
    editor: await editor(),
    coast: coast(),
    detached: quantity(false),
    ownerUpdated: quantity(true),
    planRevision: planRevision(),
  }),
)
