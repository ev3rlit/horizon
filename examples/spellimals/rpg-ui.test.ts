import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryStore } from 'everlight-engine/persistence'
import { campaign, type Travel } from './campaign'
import { escape, screens } from './screens/flow'
import { destination, goalSpot } from './screens/journey'
import { pickMap } from './screens/atlas'
import { centers, regions } from './field/world'
import { passiveChoices, seatAt } from './screens/book'

test('The mirror flower teaches reflect without duplicating the cat’s innate passive', () => {
  assert.deepEqual(passiveChoices(4, ['reflect', 'split', 'spite']), ['reflect', 'spite'])
  assert.deepEqual(passiveChoices(0, ['reflect', 'split']), ['shelter', 'reflect'])
})

async function fresh(): Promise<Travel> {
  const game = campaign(memoryStore())
  try {
    const made = await game.create('A', 0, { trip: 'a', request: 'make', keeper: '하루', seed: 47341 })
    assert.equal(made.ok, true)
    return structuredClone(game.read()!)
  } finally {
    game.dispose()
  }
}

test('A sheet holds play and restores focus without accepting input from a closed page', () => {
  const nav = screens('Field')
  const field = nav.top().key
  assert.equal(nav.read().held, false)
  assert.ok(nav.send('ShowJournal', undefined, { from: field, focus: 'book' }).ok)
  const book = nav.top().key
  assert.equal(nav.read().held, true)
  assert.equal(nav.send('ShowTalk', undefined, { from: field }).ok, false)
  assert.ok(nav.send('ShowQuest', undefined, { from: book, focus: 'quests' }).ok)
  nav.back()
  assert.equal(nav.top().key, book)
  assert.equal(nav.read().focus, 'quests')
  nav.back()
  assert.equal(nav.read().focus, 'book')
  assert.equal(nav.read().held, false)
  assert.equal(nav.send('ShowQuest', undefined, { from: book }).ok, false)
})

test('Formation swaps, moves and substitutes without creating a fourth active animal', async () => {
  const { lineup } = await fresh()
  const [a, b] = structuredClone(lineup)
  const empty = ['FL', 'FC', 'FR', 'BL', 'BC', 'BR'].find(
    (c) => !lineup.some((s) => s.cell === c),
  ) as typeof a.cell
  assert.equal(seatAt(lineup, 3, empty), false)
  assert.ok(seatAt(lineup, a.member, b.cell))
  assert.equal(lineup[1].cell, a.cell)
  assert.ok(seatAt(lineup, a.member, empty))
  assert.ok(seatAt(lineup, 3, empty))
  assert.equal(lineup.length, 3)
  assert.equal(new Set(lineup.map((s) => s.cell)).size, 3)
  assert.equal(lineup[0].member, 3)
})

test('Targets progress from the ranch bell through battle and investigation to reporting', async () => {
  const t = await fresh()
  assert.equal(destination(t), 'sodam')
  t.quest = 'Q01'
  t.step = 'investigate'
  assert.equal(destination(t), 'mud')
  t.step = 'ready'
  assert.equal(destination(t), 'mill')
  t.step = 'after'
  assert.equal(destination(t), 'wheel')
  t.step = 'report'
  assert.equal(destination(t), 'sodam')
})

test('Snowfield redirects to the next unclassified track and resumes escort at the first missing stop', async () => {
  const t = await fresh()
  t.position.region = 'snowfield'
  t.step = 'investigate'
  t.quest = 'Q09'
  t.puzzle = { id: 'Q09', values: [] }
  assert.equal(destination(t), 'shelter')
  t.puzzle.values = ['rabbit', '', 'sheep']
  assert.equal(destination(t), 'print2')
  t.step = 'report'
  assert.equal(destination(t), 'shelter')
  t.quest = 'Q10'
  t.step = 'after'
  t.puzzle = { id: 'Q10', values: ['rescue', 'wind'] }
  assert.equal(destination(t), 'marker')
  t.puzzle.values.push('marker')
  assert.equal(destination(t), 'shelter')
  t.step = 'report'
  assert.equal(destination(t), 'home')
})
test('User-supplied travel and animal names render as text', () => {
  assert.equal(escape('<img src="a">&'), '&lt;img src=&quot;a&quot;&gt;&amp;')
})

test('North-up atlas fractions select all six region centers without unlocking a quest', () => {
  for (const [i, region] of regions.entries())
    assert.deepEqual(pickMap(((i % 3) + 0.5) / 3, (Math.floor(i / 3) + 0.5) / 2), centers[region])
})

test('Tracking across a boundary targets the actual clue, escort stop or reporting bell', async () => {
  const t = await fresh()
  t.quest = 'Q02'
  t.step = 'investigate'
  assert.deepEqual(goalSpot(t), { region: 'grassland', id: 'fence' })
  t.clues = ['fence']
  t.position.region = 'snowfield'
  assert.deepEqual(goalSpot(t), { region: 'grassland', id: 'tracks' })
  t.quest = 'Q10'
  t.step = 'after'
  t.puzzle = { id: 'Q10', values: ['rescue'] }
  t.position.region = 'woodland'
  assert.deepEqual(goalSpot(t), { region: 'snowfield', id: 'wind' })
  t.step = 'report'
  assert.deepEqual(goalSpot(t), { region: 'farm', id: 'sodam' })
})
