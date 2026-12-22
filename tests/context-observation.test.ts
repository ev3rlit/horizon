import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileContexts, set, type ContextOptions } from '../src/engine/context'
import { book, program } from '../examples/reactive-context/declaration'

const plan = compileContexts(program, book.operations)
function replay(evaluation: ContextOptions['evaluation']) {
  const live = plan.create({ evaluation })
  const game = live.open({ id: 'game', kind: 'game' })
  const preview = live.open({ id: 'preview', parent: 'game' })
  const order = [...plan.ir.inputs, ...plan.ir.derived].map((x) => x.id)
  const events: unknown[] = []
  for (const scope of [game, preview]) {
    for (const name of order.toReversed())
      scope.subscribe(name, (value, old) => {
        events.push([scope.id, name, old, value, preview.read('inventory.remaining')])
      })
    scope.observe(({ id, changed, providers }) => events.push({ id, changed, providers }))
  }
  // An input order different from the declaration and conditional input switches
  // used to expose the evaluator traversal order to effectful subscribers.
  const changes = [
    set('hint.device', 'gamepad'),
    set('ui.textScale', 1.25),
    set('locale.language', 'en-US'),
    set('inventory.count', 1),
  ]
  const change = game.apply(changes)
  game.apply([
    set('hint.device', 'keyboard'),
    set('hint.keyboard', 'Enter key'),
    set('inventory.count', 2),
  ])
  const active = preview
    .trace('hint.normal')
    .map(({ key, reads, value, provider }) => ({ key, reads, value, provider }))
  const stats = live.stats()
  live.dispose()
  assert.equal(live.stats().subscriptions, 0)
  return { events, active, changed: change.scopes[1].changed, stats, order }
}
test('whole and incremental evaluation publish the same effects in declaration order after the batch settles', () => {
  const full = replay('full')
  const delta = replay('incremental')
  assert.deepEqual(delta.events, full.events)
  assert.deepEqual(delta.active, full.active)
  assert.deepEqual(
    delta.changed,
    delta.order.filter((k) => delta.changed.includes(k)),
  )
  assert.deepEqual(delta.events[0], ['game', 'inventory.count', 0, 1, '1 item left'])
  assert.ok(delta.stats.evaluated < full.stats.evaluated)
})
