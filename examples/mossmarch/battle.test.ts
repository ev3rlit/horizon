import test from 'node:test'
import assert from 'node:assert/strict'
import { march, restore, type Battle } from './battle'
import { gateHealth, hz, patrol, ranks, road } from './company'
import { point } from './roads'

const book = (b: Battle) => JSON.parse(JSON.stringify(b.run.snapshot()))
function close(...games: Battle[]) {
  for (const game of games) {
    game.run.dispose()
    assert.ok(Object.values(game.api.resources()).every((x) => x === 0))
  }
}
const play = (b: Battle, n: number) => {
  for (let i = 0; i < n; i++) assert.ok(b.tick())
}

test('first muster commits once, stale, blocked and unaffordable orders preserve every timer and coin', () => {
  const b = march(104)
  const first = book(b)
  assert.equal(b.tick(), false)
  assert.equal(b.rally(), false)
  assert.equal(b.order({ op: 'send', lane: 'bog', role: 'bear', revision: 0 } as never), false)
  assert.deepEqual(book(b), first)
  const order = { op: 'send', lane: 'right', role: 'bear', revision: 0 } as const
  assert.equal(b.order(order), true)
  assert.equal(b.gold(), 2)
  assert.equal(b.units('blue', 'right').at(-1)?.role, 'bear')
  const paid = book(b)
  assert.equal(b.send('guard'), false)
  assert.deepEqual(book(b), paid)
  play(b, 8)
  const available = book(b)
  assert.equal(b.order(order), false)
  assert.equal(b.send('mage'), false)
  assert.deepEqual(book(b), available)
  assert.ok(b.send('guard'))
  assert.equal(b.gold(), 0)
  assert.equal(b.state.spent, 7)
  assert.equal(b.rally(), false)
  close(b)
})

test('opposing guards can fall in one exchange without erasing a shot or double counting a kill', () => {
  const b = march()
  const pair = b.state.units.filter((u) => u.role === 'guard' && u.lane === 'left')
  for (const unit of pair) {
    unit.distance = (road - ranks.guard.reach) / 2
    assert.equal(b.actor(unit.id).setBase('Health', 7).status, 'Succeeded')
  }
  b.start()
  play(b, 1)
  assert.ok(pair.every((u) => u.windup))
  const copy = restore(book(b))
  for (const game of [b, copy]) {
    play(game, ranks.guard.windup)
    assert.deepEqual(
      game.events.map((v) => v.kind),
      ['hit', 'hit', 'fall', 'fall'],
    )
    assert.deepEqual([game.state.fallen, game.state.defeated], [1, 1])
    assert.ok(pair.every((u) => game.api.resolveSystem(u.id) === undefined))
  }
  assert.deepEqual(book(b), book(copy))
  close(b, copy)
})

test('rally moves only the far banner, cancels stale targets, and never jumps behind the enemy line', () => {
  const b = march()
  b.start()
  const guard = b.units('blue', 'left')[0],
    enemy = b.units('red', 'left')[0]
  guard.distance = 600
  enemy.distance = 335
  b.units('red', 'right')[0].distance = 660
  play(b, 1)
  assert.equal(enemy.windup?.target, guard.id)
  const gold = b.gold()
  assert.equal(b.rally('right'), true)
  assert.equal(enemy.windup, null)
  assert.equal(guard.windup, null)
  assert.equal(b.units('blue', 'left').length, 0)
  assert.equal(b.gold(), gold - 1)
  assert.ok(guard.distance <= road - 660 - 55)
  assert.equal(b.actor(guard.id).readTagCount('March.Wind'), 1)
  assert.equal(
    b
      .actor(b.units('blue', 'right').find((u) => u.role === 'guard' && u !== guard)!.id)
      .readTagCount('March.Wind'),
    0,
  )
  const rallied = book(b)
  assert.equal(b.rally('left'), false)
  assert.deepEqual(book(b), rallied)
  assert.ok(b.pause())
  const paused = book(b)
  const copy = restore(paused)
  assert.deepEqual(copy.events, [])
  assert.equal(copy.tick(), false)
  assert.equal(copy.send('guard'), false)
  assert.deepEqual(book(copy), paused)
  for (const game of [b, copy]) {
    game.events.length = 0
    game.pause()
    play(game, hz * 4)
    assert.equal(game.rallyCooldown(), 14)
  }
  assert.deepEqual(b.events, copy.events)
  assert.deepEqual(book(b), book(copy))
  close(b, copy)
})

test('scouts capture a bridge, autonomous patrols obey the flag, and no input has a real loss', () => {
  const b = march()
  b.flag('right')
  b.start()
  play(b, hz * patrol)
  assert.ok(b.events.some((e) => e.kind === 'bridge' && e.side === 'blue'))
  assert.ok(
    b.events.some((e) => e.kind === 'arrive' && e.free && e.side === 'blue' && e.at.lane === 'right'),
  )
  assert.equal(b.state.spent, 0)
  while (b.tick()) {}
  assert.equal(b.state.phase, 'lost')
  assert.equal(b.life('blue'), 0)
  assert.ok(b.life('red') > 0 && b.life('red') < gateHealth)
  const ended = book(b)
  assert.equal(b.start(), false)
  assert.equal(b.pause(), false)
  assert.equal(b.send('guard'), false)
  assert.deepEqual(book(b), ended)
  assert.equal(b.events.filter((e) => e.kind === 'end').length, 1)
  close(b)
})

test('damaged clocks, false owners, switched teams and impossible windups cannot be resumed', () => {
  const b = march()
  b.start()
  play(b, 70)
  for (const change of [
    (p: Battle['state']) => p.seed++,
    (p: Battle['state']) => (p.phase = 'won'),
    (p: Battle['state']) => (p.bridges.left = 'blue'),
    (p: Battle['state']) => (p.units[0].side = 'red'),
    (p: Battle['state']) => (p.units[0].windup = { target: 999, release: 71 }),
    (p: Battle['state']) => p.units.pop(),
  ]) {
    const saved = book(b)
    change(saved.processors.find((p: { id: string }) => p.id === 'Mossmarch').state)
    assert.throws(() => restore(saved))
  }
  close(b)
})

test('both road halves follow the painting and meet without a jump on the bridge decks', () => {
  for (const lane of ['left', 'right'] as const) {
    assert.deepEqual(point({ lane, at: 500 }), { x: lane === 'left' ? 242 : 774, y: 768 })
    for (let at = 1; at <= road; at++) {
      const a = point({ lane, at: at - 1 }),
        b = point({ lane, at })
      assert.ok(a.y > b.y)
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1.6)
    }
  }
})

test('one decision at eight seconds reverses the same battle without changing the patrol lane', () => {
  const hold = march(41, 0)
  assert.ok(hold.send('guard', 'right'))
  play(hold, 2 * hz)
  assert.ok(hold.send('bear', 'left'))
  play(hold, 5 * hz)
  assert.ok(hold.send('archer', 'right'))
  play(hold, hz)
  const reinforce = restore(book(hold))
  assert.deepEqual(book(reinforce), book(hold))
  assert.ok(reinforce.rally())
  assert.equal(hold.state.flag, reinforce.state.flag)
  assert.equal(hold.gold(), reinforce.gold() + 1)
  function finish(b: Battle) {
    while (b.tick()) {}
    return [b.state.phase, b.life('blue'), b.life('red'), b.frame() / hz]
  }
  assert.deepEqual(finish(hold), ['lost', 0, 219, 52.85])
  assert.deepEqual(finish(reinforce), ['won', 270, 0, 26.6])
  close(hold, reinforce)
})

test('a mage strikes three distinct enemies in order, combining star damage, falloff, and armor', () => {
  const b = march()
  assert.ok(b.send('mage', 'right'))
  const member = b.units('blue').at(-1)!
  member.distance = 416
  const [first, second, third] = b.units('red')
  for (const [index, enemy] of [first, second, third].entries()) {
    enemy.lane = 'right'
    enemy.distance = 410 - 70 * index
  }
  assert.equal(b.actor(first.id).apply('Starlight', { source: b.forts.blue }).status, 'Succeeded')
  play(b, ranks.mage.windup + 1)
  const hits = b.events.flatMap((e) =>
    e.kind === 'hit' && e.id === member.id ? [[e.victim, e.damage, e.boosted]] : [],
  )
  assert.deepEqual(hits, [
    [first.id, 19, true],
    [second.id, 9, false],
    [third.id, 7, false],
  ])
  close(b)
})
