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
