import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPassage } from '../src/continuous/physics'
import {
  type Workspace,
  changeDefinition,
  initial,
  projectWorldSchema,
  startWorkspace,
  type ProjectWorld,
} from '../src/continuous/session'

function captureWorld(s: Workspace): ProjectWorld {
  const { wing, x, y, z } = s.passage.read()
  return projectWorldSchema.parse({
    main: s.doc.read(),
    draft: s.b.read().values,
    cart: { wing, x, y, z },
  })
}

const world = {
  main: { revision: 100, values: initial },
  draft: initial,
  cart: { wing: 'east', x: 0, y: 1, z: 3 },
} satisfies ProjectWorld

test('an existing local copy keeps A, pending B and the parked cart with fresh play and review state', async (t) => {
  const s = await startWorkspace()
  t.after(s.close)
  assert.deepEqual(captureWorld(s), world)
  s.event('damage')
  s.event('key')
  await s.edit({ east: 4800, tree: 4.5, material: 'v2', light: 900 })
  await s.compare(['east', 'material'])
  s.push('east', true)
  for (let i = 0; i < 120; i++) s.advance()
  assert.equal(s.doc.apply(s.doc.approve(s.pair!.review)).revision, 101)
  assert.ok(s.park(0, 'east'))
  await s.compare(['tree'])
  s.push('east', true)
  for (let i = 0; i < 120; i++) s.advance()
  const approval = s.doc.approve(s.pair!.review)
  assert.deepEqual([s.hp, s.key], [90, 1])
  const copy = projectWorldSchema.parse(JSON.parse(JSON.stringify(captureWorld(s))))
  assert.deepEqual(copy, {
    main: { revision: 101, values: { ...initial, east: 4800, material: 'v2' } },
    draft: { ...initial, east: 4800, tree: 4.5, material: 'v2', light: 900 },
    cart: { ...world.cart, z: 0 },
  } satisfies ProjectWorld)
  const next = await startWorkspace(copy)
  t.after(next.close)
  assert.deepEqual(captureWorld(next), copy)
  assert.deepEqual([next.hp, next.key, next.tick, next.moving, next.pair], [100, 0, 0, false, undefined])
  assert.equal(next.doc.undo().reason, 'history')
  assert.equal(next.doc.apply(approval).reason, 'approval')
  assert.equal(next.b.base.revision, 101)
  await next.compare(['tree'])
  assert.throws(() => next.doc.approve(next.pair!.review), /missing-evidence/)
  next.push('east', true)
  for (let i = 0; i < 120; i++) next.advance()
  assert.equal(next.doc.apply(next.doc.approve(next.pair!.review)).revision, 102)
  assert.equal(next.doc.read().values.tree, 4.5)
  assert.equal(s.doc.read().values.tree, 3)
})

test('B restores definition and instance overrides together and accepts further editor writes', async (t) => {
  const source = await startWorkspace()
  t.after(source.close)
  await source.edit(changeDefinition(source.b.read().values, 3500))
  await source.edit({ west: 3900 })
  const snapshot = captureWorld(source)
  const opening = startWorkspace(snapshot)
  snapshot.draft.east = 2400
  const next = await opening
  t.after(next.close)
  assert.deepEqual(next.b.read().values, source.b.read().values)
  await next.edit(changeDefinition(next.b.read().values, 4300))
  assert.deepEqual(next.b.read().values, { ...initial, east: 4300, west: 3900, common: 4300 })
  assert.deepEqual(next.doc.read(), world.main)
})

test('a moving or blocked west cart reopens at the exact observed position with fresh counters', async (t) => {
  const source = await startWorkspace()
  t.after(source.close)
  source.push('west')
  for (let i = 1; i <= 120; i++) {
    source.advance()
    if (i !== 8 && i !== 120) continue
    const snapshot = captureWorld(source)
    assert.equal(snapshot.cart.wing, 'west')
    assert.equal(snapshot.cart.x, -10)
    if (i === 8) assert.equal(source.passage.read().velocity, -3)
    else assert.ok(source.passage.read().contacts > 0)
    const next = await startWorkspace(snapshot)
    t.after(next.close)
    assert.deepEqual(captureWorld(next), snapshot)
    assert.deepEqual(next.passage.read(), {
      ...snapshot.cart,
      velocity: 0,
      step: 0,
      contacts: 0,
      floorContacts: 0,
      minDistance: 0,
      firstContact: 0,
      passed: 0,
    })
    next.advance()
    assert.deepEqual(captureWorld(next), snapshot)
    next.close()
    assert.throws(() => next.passage.read(), /closed/)
    assert.throws(() => next.b.read(), /closed/)
  }
})

test('reject unsound documents and blocked or off-lane positions before publication', async () => {
  const main = world.main
  for (const input of [
    { ...world, approval: {} },
    { ...world, main: { ...main, revision: Number.MAX_SAFE_INTEGER } },
    { ...world, main: { ...main, revision: -1 } },
    { ...world, main: { ...main, values: { ...initial, east: 0 } } },
    { ...world, main: { ...main, values: { ...initial, west: 8000 } } },
    { ...world, draft: { ...initial, common: 2.4 } },
    { ...world, draft: { ...initial, tree: Infinity } },
    { ...world, draft: { ...initial, material: 'unknown' } },
    { ...world, draft: { ...initial, light: -1 } },
    { ...world, draft: { ...initial, secret: 'private' } },
    { ...world, cart: { ...world.cart, velocity: 3 } },
    { ...world, cart: { ...world.cart, wing: 'west' } },
    { ...world, cart: { ...world.cart, y: 1.5 } },
    { ...world, cart: { ...world.cart, z: -7.51 } },
    { ...world, cart: { ...world.cart, z: 0.89 } },
    { ...world, cart: { ...world.cart, z: 0 }, draft: { ...initial, east: 4800 } },
  ])
    assert.equal(projectWorldSchema.safeParse(input).success, false)
  const cart = { ...world.cart, z: 0 }
  await assert.rejects(startWorkspace({ ...world, cart }))
  await assert.rejects(createPassage(initial, cart), /invalid-cart-position/)
})
