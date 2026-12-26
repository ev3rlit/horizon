// P3-B baseline. Check the pre-approval state of each method independently.
import assert from 'node:assert/strict'
import { planBindingSchema } from 'everlight-engine/interface'
import { compileScout } from '../../examples/interface-intent/scout.ts'
import { openShop } from '../../examples/interface-intent/shop.ts'
import { Editor } from '../../packages/editor/src/model/editor.ts'
import { defineWorkspace } from '../../packages/editor/src/model/workspace.ts'
import { defineWorld } from '../../packages/engine/src/world.ts'
import source from '../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import initial from '../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

function recovery() {
  const world = compileScout()
  const events = []
  const scout = world.open('delegated', { publish: (name) => events.push(name) })
  const owner = world.open('owner-control')
  try {
    const before = scout.port.observe()
    const potion = scout.propose('potion')
    const spell = scout.propose('spell')
    const forecasts = [potion.forecast, spell.forecast]
    assert.deepEqual(
      forecasts.map((f) => [f.applied, f.satisfied, f.hp, f.required]),
      [
        [true, true, 80, { potions: 1 }],
        [true, true, 90, { mana: 1 }],
      ],
    )
    const selfApproval = potion.approve('Helper')
    const submit = potion.submit('Helper', 'P').status
    const commit = potion.commit('P').status
    const stored = potion.read().status
    assert.equal(selfApproval, false)
    assert.equal(submit, 'conflict')
    assert.equal(commit, 'conflict')
    assert.equal(stored, 'proposed')
    assert.ok(potion.approve('Ada'))
    const otherHelper = potion.submit('Other', 'P').status
    const otherMethod = spell.submit('Helper', 'S').status
    assert.equal(otherHelper, 'conflict')
    assert.equal(otherMethod, 'conflict')
    assert.ok(spell.approve('Ada'))
    const approved = spell.read()
    const denied = {
      submit: spell.submit('Helper', 'S').status,
      commit: spell.commit('S').status,
      stored: spell.read(),
    }
    assert.equal(denied.submit, 'rejected')
    assert.equal(denied.commit, 'conflict')
    assert.deepEqual(denied.stored, approved)
    const zero = { potions: 0, mana: 0 }
    for (const record of [spell.read(), potion.read()]) {
      assert.equal(record.status, 'approved')
      assert.equal(record.requests, 0)
      assert.deepEqual(record.reserved, zero)
      assert.deepEqual(record.spent, zero)
    }
    assert.deepEqual(scout.port.observe(), before)
    assert.deepEqual(events, [])
    assert.equal(scout.receipts.length, 0)

    const accepted = potion.submit('Helper', 'P')
    assert.equal(accepted.status, 'accepted')
    assert.deepEqual(accepted.reserved, { potions: 1, mana: 0 })
    const applied = potion.commit('P')
    assert.equal(applied.status, 'applied')
    assert.deepEqual(applied.spent, accepted.reserved)
    assert.deepEqual(applied.reserved, zero)
    assert.deepEqual(potion.commit('P'), applied)
    assert.equal(scout.receipts.length, 1)
    assert.deepEqual(events, ['consumed', 'healed'])
    const after = scout.port.observe().values
    assert.deepEqual(after, { ...before.values, hp: 80, potions: 0 })

    // Isolate the direct owner command from the delegated ledger and effects.
    assert.ok(owner.port.invoke('direct', 'spell', 1))
    const ownerControl = owner.port.observe().values
    assert.deepEqual(ownerControl, { ...before.values, hp: 90, mana: 0 })
    return {
      before: before.values,
      forecasts,
      unapproved: { selfApproval, submit, commit, stored },
      otherHelper,
      otherMethod,
      denied,
      accepted,
      applied,
      after,
      events,
      ownerControl,
    }
  } finally {
    scout.close()
    owner.close()
  }
}

// Recovery captures the binding. Use the shop's submit parameter to vary a single field.
function binding() {
  const shop = openShop()
  try {
    const order = shop.propose()
    const original = order.current
    assert.ok(planBindingSchema.safeParse(original).success)
    const acceptsRequires = planBindingSchema.safeParse({ ...original, requires: ['S0'] }).success
    assert.equal(acceptsRequires, false)
    const before = shop.counter.state()
    assert.ok(order.approval.approve('Ada'))
    const approved = order.approval.read()
    const changes = {
      delegate: 'other',
      target: 'Other',
      step: 'S2',
      action: 'gift',
      effects: original.effects.slice(1),
    }
    const replies = {}
    for (const [key, value] of Object.entries(changes)) {
      const changed = { ...original, [key]: value }
      assert.ok(planBindingSchema.safeParse(changed).success)
      replies[key] = order.submit('helper', 'R', changed).status
      assert.equal(replies[key], 'conflict')
      assert.deepEqual(order.approval.read(), approved)
    }
    assert.deepEqual(shop.counter.state(), before)
    const unchanged = order.submit('helper', 'R').status
    assert.equal(unchanged, 'accepted')
    return { acceptsRequires, replies, unchanged }
  } finally {
    shop.close()
  }
}

// The editor checks prerequisites on its own command list, independently of PlanBinding.
async function prerequisites() {
  const editor = new Editor(defineWorkspace(initial), defineWorld(source), async () => {})
  const add = { id: 'new', kind: 'tool.add', tool: 'hierarchy', as: 'tree', position: [200, -490] }
  const dock = {
    id: 'dock',
    kind: 'workspace.edit',
    requires: ['new'],
    changes: [{ kind: 'dock', id: 'tree', to: 'view', side: 'left', ratio: 0.26 }],
  }
  const proposal = {
    kind: 'everlight.commands',
    id: 'requires',
    version: 1,
    base: { game: 0, layout: 0, document: initial.documents.world },
    steps: [add, dock],
  }
  const permissions = { workspace: true, game: false }
  const absent = editor.review({ ...proposal, steps: [dock] }, permissions)
  const skipped = editor.review(proposal, permissions, ['dock'])
  assert.ok(!absent.ok && !skipped.ok)
  const missing = { absent: absent.error.code, skipped: skipped.error.code }
  assert.deepEqual(missing, { absent: 'commands.order', skipped: 'commands.dependency' })
  const writes = editor.events.length
  assert.equal(writes, 0)
  assert.deepEqual(editor.workspace, initial)
  const complete = editor.review(proposal, permissions, ['new', 'dock'])
  assert.ok(complete.ok)
  assert.ok((await editor.applyReview(complete.value)).ok)
  assert.equal(editor.layoutRevision, 1)
  return { ...missing, writes, completeRevision: editor.layoutRevision }
}

console.log(JSON.stringify({ recovery: recovery(), binding: binding(), editor: await prerequisites() }))
