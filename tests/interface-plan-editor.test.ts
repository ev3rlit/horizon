import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openCoastPlan, openPurchasePlan } from '../examples/interface-intent/plan-editor.ts'

const east = { targetRegion: 'east-coast', entityBudget: 8000 }
const west = { targetRegion: 'west-coast', entityBudget: 10000 }

test('P3-A · an atomic two-field edit reaches the helper and retires the original city approval', () => {
  const { source, host } = openCoastPlan()
  const original = source.read()!
  assert.deepEqual(original.intent.arguments, west)
  const review = original.review!
  assert.equal(review.selected.value, 8420)
  assert.ok(source.approve(review))
  assert.ok(source.edit({ revision: 3, replace: east }).ok)
  assert.deepEqual(host.intent('helper'), { id: 'I-coast', revision: 4, arguments: east })
  assert.equal(source.read()?.review?.selected.value, 8000)
  assert.equal(source.read()?.review?.selected.target, 'east-coast')
  assert.equal(host.edit('helper', { revision: 3, replace: { entityBudget: 8000 } }).ok, false)
  assert.equal(source.approve(review), false)
  assert.notEqual(host.submit('helper', 'build', review), 'accepted')
  assert.equal(host.read().requests, 0)
  assert.equal(host.intent('helper')?.revision, 4)
})

test('P3-A · a helper winning the edit requires a new human review, an unauthorized mixed patch is atomic', () => {
  const { source, host } = openCoastPlan()
  const before = host.read()
  const patch = { revision: 3, replace: east }
  assert.equal(host.edit('helper', patch).ok, false)
  assert.equal(host.edit('advisor', { revision: 3, replace: { entityBudget: 9000 } }).ok, false)
  assert.equal(host.edit('helper', { revision: 3, replace: { entityBudget: -1 } }).ok, false)
  assert.equal(source.edit({ revision: 3, replace: { targetRegion: 'north' } }).ok, false)
  assert.equal(host.intent('visitor'), undefined)
  assert.deepEqual(host.read(), before)
  assert.ok(host.edit('helper', { revision: 3, replace: { entityBudget: 9000 } }).ok)
  assert.equal(source.edit(patch).ok, false)
  const current = source.read()!.intent
  assert.deepEqual(current, { id: 'I-coast', revision: 4, arguments: { ...west, entityBudget: 9000 } })
  assert.ok(source.edit({ ...patch, revision: current.revision }).ok)
  assert.deepEqual(host.intent('helper'), { id: 'I-coast', revision: 5, arguments: east })
})

test('P3-A · no-op retains approval, quantity change releases the unsent order before commit', async (t) => {
  const { host, source, counter } = openPurchasePlan()
  t.after(() => counter.close())
  const original = source.read()!.review!
  assert.ok(source.approve(original))
  const generations = host.generations()
  assert.ok(source.edit({ revision: 3, replace: { quantity: 2 } }).ok)
  assert.equal(host.generations(), generations)
  assert.equal(host.submit('helper', 'R1', original), 'accepted')
  assert.equal(source.read()!.reserved.coin, 8)
  assert.ok(source.edit({ revision: 3, replace: { quantity: 1 } }).ok)
  const after = source.read()!
  assert.deepEqual(
    [after.intent.revision, after.reserved.coin, after.spent.coin, after.remaining],
    [4, 0, 0, 0],
  )
  assert.equal(after.orders[0].status, 'rejected')
  assert.equal(after.orders[0].revision, 3)
  assert.equal(host.intent('helper'), undefined)
  assert.deepEqual(Object.keys(host.order('helper', 'R1')!).sort(), [
    'id',
    'recordRevision',
    'ref',
    'status',
  ])
  let writes = 0
  await host.commit('helper', 'R1', () => {
    writes++
    return { status: 'unknown' }
  })
  assert.ok(source.edit({ revision: 4, replace: { quantity: 2 } }).ok)
  assert.equal(source.read()?.intent.revision, 5)
  assert.notEqual(host.submit('helper', 'R2', original), 'accepted')
  assert.equal(source.approve(original), false)
  assert.deepEqual([writes, counter.state().cash, counter.outputs, host.read().requests], [0, 20, [], 1])
})

test('P3-A · approved effect comparison comes from an actual purchase and preserves the historical revision', async (t) => {
  const { source, counter } = openPurchasePlan()
  t.after(() => counter.close())
  const review = source.read()!.review!
  assert.ok(source.approve(review))
  assert.equal(await source.execute(review), 'applied')
  assert.ok(source.edit({ revision: 3, replace: { quantity: 1 } }).ok)
  const current = source.read()!
  assert.equal(current.spent.coin, 8)
  assert.equal(current.remaining, 0)
  assert.equal(current.orders.length, 1)
  const [o] = current.orders
  assert.equal(o.revision, 3)
  assert.deepEqual(o.actual, o.expected)
  assert.deepEqual(counter.state(), { cash: 12, stock: 6, items: 2 })
  assert.deepEqual(counter.outputs, [2])
})
