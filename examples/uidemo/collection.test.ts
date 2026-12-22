import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collect } from './collection'
import { crew, power, member } from './content'
import { create, go, back, restore, save, current, top, launch, step } from './model'
import { fixture } from './scenarios'
test('D · reveal, skip and restore settle the same five draws once', () => {
  const before = fixture('D')
  const states = ['reveal', 'skip', 'restore'].map((mode) => {
    const s = create(structuredClone(before), 21)
    collect(s, { op: 'draw', n: 5 })
    if (mode === 'restore') return restore(save(s)!).g
    if (mode === 'reveal') for (let i = 0; i < 4; i++) top(s).tab = i + 1
    back(s)
    assert.equal(current(s).page, 22)
    return s.g
  })
  assert.deepEqual(states[0], states[1])
  assert.deepEqual(states[1], states[2])
  assert.ok(states[0].last[0].fresh)
  assert.equal(states[0].bag.invite, 0)
  const g = fixture('D')
  g.crew = crew.map((x) => member(x.id))
  collect(create(g, 21), { op: 'draw', n: 5 })
  assert.equal(g.bag.seal, 5)
})
test('D · transfer updates both owners, personal letter is unique, upgraded skill commits in GAS', () => {
  const s = create(fixture('D'), 2),
    g = s.g
  for (const hero of [0, 1]) {
    go(s, 11, { hero })
    collect(s, { op: 'gear', index: 0 })
    assert.equal(power(g.crew[hero], g.equipment), 26)
  }
  assert.equal(power(g.crew[0], g.equipment), 20)
  go(s, 13, { hero: 1 })
  for (let i = 0; i < 2; i++) collect(s, { op: 'gift', item: 'flower', n: 1 })
  assert.equal(g.mail.filter((x) => x.id === 'bond1').length, 1)
  go(s, 10, { hero: 1 })
  collect(s, { op: 'skill' })
  for (const id of [15, 16, 17]) go(s, id, { stage: 0 })
  launch(s)
  for (let i = 0; i < 16; i++) step(s)
  assert.ok(s.engine!.log.some((x) => x.action === '우산 아래 Lv.2'))
  assert.equal(s.engine!.log.find((x) => x.action === '광역 충격')!.delta, -13)
})
