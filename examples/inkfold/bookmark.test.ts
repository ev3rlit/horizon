import test from 'node:test'
import assert from 'node:assert/strict'
import { bookmark } from './bookmark'
import { tale } from './tale'

test('a suspended move has one usable preview that neither commits nor rerolls the page', () => {
  const t = tale()
  const peek = { action: 'across', revision: 0 } as const
  const book = t.run.snapshot()
  const read = bookmark(JSON.stringify({ book, peek, choice: -1 }))
  assert.deepEqual(read.game.run.snapshot(), book)
  assert.equal(read.game.api.randomCursor, 0)
  assert.deepEqual(read.pending!.turn, read.game.play(read.pending!.order))
  assert.equal(read.game.play(peek), undefined)
  assert.equal(read.game.api.randomCursor, 6)
  const reward = read.game.run.snapshot()
  const second = bookmark(JSON.stringify({ book: reward, choice: 1 }))
  assert.equal(second.pending, undefined)
  assert.equal(second.choice, 1)
  assert.deepEqual(second.game.run.snapshot(), reward)
  assert.ok(second.game.choose(1, 1))
  assert.equal(second.game.state.route[0].path, 'pass')
  for (const g of [t, read.game, second.game]) g.run.dispose()
})
test('a damaged bookmark cannot open a finished page, stale move or nonexistent path', () => {
  const t = tale()
  const book = t.run.snapshot()
  const peek = { action: 'cut', revision: 0, cell: 3 }
  for (const value of [
    null,
    {},
    { book, peek },
    { book, peek: null },
    { book, peek: { action: 'across', revision: 1 } },
    { book, choice: 0 },
    { book, choice: -2 },
  ])
    assert.throws(() => bookmark(JSON.stringify(value)))
  t.play({ action: 'across', revision: 0 })
  for (const value of [{ peek }, { choice: 2 }, { choice: 0.5 }])
    assert.throws(() => bookmark(JSON.stringify({ book: t.run.snapshot(), ...value })))
  t.choose(0, 1)
  while (t.state.phase === 'turn') t.play({ action: 'rest', revision: t.state.revision })
  assert.equal(t.state.phase, 'dead')
  assert.throws(() => bookmark(JSON.stringify({ book: t.run.snapshot() })), /Finished journey/)
  t.run.dispose()
})

test('a pending fold has one exact shape, with no stale cell from a previous move', () => {
  const t = tale()
  const book = t.run.snapshot()
  assert.throws(() =>
    bookmark(JSON.stringify({ book, peek: { action: 'across', revision: 0, cell: 7 } })),
  )
  assert.throws(() =>
    bookmark(JSON.stringify({ book, peek: { action: 'rest', revision: 0, confirm: true } })),
  )
  assert.deepEqual(t.run.snapshot(), book)
  t.run.dispose()
})

test('a fork must contain one of each path in display order and consume exactly six draws', () => {
  const t = tale()
  t.play({ action: 'across', revision: 0 })
  const original = t.run.snapshot()
  for (const fault of [
    'wrong cursor',
    'reversed paths',
    'two brooks',
    'changed rotation',
    'swapped charms',
    'missing kill',
  ]) {
    const data = JSON.parse(JSON.stringify(original))
    const p = data.processors.find((part: { id: string }) => part.id === 'Paper').state
    const a = data.processors.find((part: { id: string }) => part.id === 'Gameplay').state
    const [left, right] = p.offers
    if (fault === 'wrong cursor') a.random += 1
    if (fault === 'reversed paths') p.offers.reverse()
    if (fault === 'two brooks') right.path = 'brook'
    if (fault === 'changed rotation') left.rotation = (left.rotation + 1) % 4
    if (fault === 'swapped charms') [left.charm, right.charm] = [right.charm, left.charm]
    if (fault === 'missing kill') p.kills = 0
    assert.throws(() => bookmark(JSON.stringify({ book: data, choice: 0 })), fault)
  }
  assert.deepEqual(t.run.snapshot(), original)
  t.run.dispose()
})

test('a chosen path and the next formation can be verified without rerolling anything in the loaded run', () => {
  const t = tale()
  t.play({ action: 'across', revision: 0 })
  t.choose(0, 1)
  const original = t.run.snapshot()
  for (const fault of ['changed reflection', 'extra spring', 'missing foe']) {
    const data = JSON.parse(JSON.stringify(original))
    const p = data.processors.find((part: { id: string }) => part.id === 'Paper').state
    if (fault === 'changed reflection') p.route[0].reverse = !p.route[0].reverse
    if (fault === 'extra spring')
      p.wells.push(Array.from({ length: 25 }, (_, i) => i).find((n) => !p.wells.includes(n)))
    if (fault === 'missing foe') p.kills++
    assert.throws(() => bookmark(JSON.stringify({ book: data })), fault)
  }
  const copy = bookmark(JSON.stringify({ book: original })).game
  assert.equal(copy.api.randomCursor, 6)
  assert.deepEqual(copy.run.snapshot(), original)
  assert.deepEqual(copy.paint(), t.paint())
  t.run.dispose()
  copy.run.dispose()
})

test('a book before the first fork has not rolled a die, even with a valid seed', () => {
  const t = tale()
  const data = JSON.parse(JSON.stringify(t.run.snapshot()))
  data.processors.find((part: { id: string }) => part.id === 'Gameplay').state.random = 1
  assert.throws(() => bookmark(JSON.stringify({ book: data })))
  t.run.dispose()
})
