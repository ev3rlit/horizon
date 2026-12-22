import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveAbility, inspectAbility, scalar } from 'everlight-engine/gameplay'
import { plan, rules, compileBook } from './paper'
import { tale, type Tale, type Move } from './tale'
import { apply, journey } from './pilgrims'
import { damages, report } from './reading'

const checkpoint = (t: Tale) => JSON.parse(JSON.stringify(t.run.snapshot()))
const act = (t: Tale, m: Move) => {
  const o = { ...m, revision: t.state.revision }
  assert.equal(t.reason(o), undefined)
  const forecast = t.preview(o)!
  const result = t.play(o)!
  assert.deepEqual(forecast, result)
  return result
}
function close(t: Tale) {
  t.run.dispose()
  assert.ok(Object.values(t.api.resources()).every((n) => n === 0))
}
test('a folded archer reads the transferred hit from the paid crease, not the renderer', () => {
  const transfer = deriveAbility(rules, { kind: 'Effect', id: 'Crease' }, 'ThinPaper', {
    op: 'replace',
    path: ['modifiers', 0, 'magnitude'],
    value: scalar(0),
  })
  const thin = deriveAbility(transfer, { kind: 'Ability', id: 'Fold' }, 'Fold.Dry', {
    op: 'replace',
    path: ['implementation', 'parameters', 'steps', 1, 'effect'],
    value: 'ThinPaper',
  })
  const altered = compileBook({
    ...thin,
    actors: thin.actors!.map((a) => ({
      ...a,
      grants: a.grants!.map((g) => (g === 'Fold' ? 'Fold.Dry' : g)),
    })),
  })
  assert.equal(inspectAbility(altered.ir, { kind: 'Ability', id: 'Fold.Dry' }).root, 'Fold')
  assert.equal(inspectAbility(altered.ir, { kind: 'Effect', id: 'ThinPaper' }).root, 'Crease')
  for (const p of [plan, altered, plan]) {
    const t = tale(undefined, 317, p)
    const crow = t.state.foes[0]
    const seen: { id: string; boost: number; source: number | null }[] = []
    t.hero.observe((n) => {
      if (n.tag !== 'EffectAdded') return
      const snap = t.hero.snapshot()
      if (snap.tags['Paper.Folded'])
        seen.push({
          id: snap.effects[0].definition,
          boost: t.hero.read('Transfer'),
          source: snap.effects[0].sourceId,
        })
    })
    const turn = act(t, { action: 'across' })
    assert.deepEqual(seen, [
      { id: p === plan ? 'Crease' : 'ThinPaper', boost: p === plan ? 1 : 0, source: t.hero.id },
    ])
    assert.equal(turn.end.ink, 1)
    assert.equal(turn.beats[1].hits[0].id, crow.id)
    assert.equal(turn.beats[1].hits[0].damage, p === plan ? 3 : 2)
    assert.equal(t.hero.read('Transfer'), 0)
    assert.equal(t.state.phase, p === plan ? 'cleared' : 'turn')
    if (p !== plan) assert.equal(t.paint().figures[0].hp, 1)
    close(t)
  }
})
test('wet ink reduces the immediate counter, survives one more reaction, then expires', () => {
  const t = tale()
  const slash = act(t, { action: 'cut', cell: 18 })
  assert.deepEqual(
    slash.beats.map((b) => b.kind),
    ['cut', 'strike'],
  )
  assert.equal(slash.end.hp, 8)
  assert.equal(slash.end.figures[0].wet, true)
  const cont = tale(checkpoint(t))
  const muted = act(t, { action: 'rest' })
  assert.deepEqual(act(cont, { action: 'rest' }), muted)
  assert.equal(muted.beats.at(-1)!.hits[0].damage, 0)
  assert.equal(muted.end.figures[0].wet, false)
  assert.equal(t.hero.read('Guard'), 0)
  assert.equal(t.hero.read('Ink'), 3)
  const dry = act(t, { action: 'rest' })
  assert.equal(dry.end.hp, 7)
  assert.equal(t.run.tick, 3_000_000)
  close(cont)
  close(t)
})
test('the same pair of talismans turns a sweep into a chain, dropping the next scheduled strike', () => {
  const t = tale()
  act(t, { action: 'across' })
  assert.equal(t.choose(0, 1), true)
  act(t, { action: 'down' })
  act(t, { action: 'step', cell: 16 })
  act(t, { action: 'step', cell: 21 })
  act(t, { action: 'cut', cell: 11 })
  assert.equal(t.choose(0, 6), true)
  assert.deepEqual(
    t.state.route.map((r) => r.charm),
    ['echo', 'cinnabar'],
  )
  const start = checkpoint(t)
  const left = act(t, { action: 'across' })
  assert.deepEqual(
    left.beats.map((b) => b.kind),
    ['fold', 'strike', 'echo', 'skip'],
  )
  assert.deepEqual(
    left.beats.map((b) => b.hits.map((h) => h.damage)),
    [[], [5, 5], [1], []],
  )
  assert.deepEqual([...damages(left.beats).values()], [5, 6])
  assert.deepEqual([...damages([left.beats[1]]).values()], [5, 5])
  assert.equal(report(left.beats[1], left), '자신 −5 × · 거북 −5')
  assert.deepEqual([...damages([left.beats[2]]).values()], [1])
  assert.equal(damages([left.beats[3]]).size, 0)
  assert.equal(left.end.hp, 8)
  assert.equal(left.end.figures.length, 0)
  assert.equal(left.end.marks.length, 0)
  assert.equal(t.api.resources().owners, 1)
  const other = tale(start)
  const right = act(other, { action: 'down' })
  assert.notDeepEqual(left.end, right.end)
  assert.ok(right.end.figures.length > 0)
  close(t)
  close(other)
})
test('a cold resume before every move and every reward reproduces all five pages and spends once', () => {
  const script = journey(317, 'read')
  assert.equal(script.outcome, 'won')
  const direct = tale()
  let fork = tale()
  let offers = 0
  for (const d of script.inputs) {
    const before = checkpoint(fork)
    close(fork)
    fork = tale(before)
    assert.deepEqual(checkpoint(fork), before)
    const path = 'choice' in d ? fork.previewPath(d.choice, d.revision) : undefined
    if ('choice' in d) {
      assert.equal(fork.state.offers.length, 2)
      assert.equal(fork.api.randomCursor, ++offers * 6)
      assert.deepEqual(direct.state.offers, fork.state.offers)
      assert.equal(fork.choose(-1, d.revision), false)
      assert.ok(path)
      assert.equal(fork.previewPath(2, d.revision), undefined)
      assert.equal(fork.previewPath(1, d.revision - 1), undefined)
      assert.deepEqual(fork.previewPath(d.choice, d.revision), path)
      assert.deepEqual(checkpoint(fork), before)
    } else {
      const read = fork.preview(d)
      for (let i = 0; i < 6; i++) assert.deepEqual(fork.preview(d), read)
      assert.deepEqual(checkpoint(fork), before)
    }
    assert.ok(apply(direct, d))
    assert.ok(apply(fork, d))
    if (path) assert.deepEqual(fork.paint(), path)
    assert.deepEqual(checkpoint(fork), checkpoint(direct))
    const after = checkpoint(fork)
    assert.equal(apply(fork, d), false)
    assert.deepEqual(checkpoint(fork), after)
    assert.equal(fork.run.tick, fork.state.moves * 1_000_000)
  }
  assert.equal(offers, 4)
  assert.equal(fork.api.randomCursor, 24)
  assert.equal(fork.state.phase, 'won')
  assert.equal(fork.state.kills, 11)
  const fresh = tale()
  assert.equal(fresh.api.randomCursor, 0)
  assert.equal(fresh.state.moves, 0)
  assert.deepEqual(fresh.state.route, [])
  assert.equal(fresh.hero.readTagCount('Charm'), 0)
  close(fresh)
  close(direct)
  close(fork)
})
test('the first fork shows capped recovery and the actual next formation on each road', () => {
  const t = tale()
  act(t, { action: 'across' })
  const before = checkpoint(t)
  const brook = t.previewPath(0, 1)!
  const pass = t.previewPath(1, 1)!
  assert.equal(brook.hp, 9)
  assert.equal(brook.ink, 1)
  assert.equal(pass.ink, 3)
  assert.notDeepEqual(brook.figures, pass.figures)
  assert.deepEqual(before, checkpoint(t))
  assert.equal(t.choose(1, 1), true)
  assert.deepEqual(t.paint(), pass)
  assert.equal(t.previewPath(1, 1), undefined)
  close(t)
})
test('a turn has no timeout; invalid cells and unaffordable folds do not change the book', () => {
  const t = tale()
  const before = checkpoint(t)
  for (let i = 0; i < 100; i++) {
    t.options()
    t.paint()
    assert.equal(t.preview({ action: 'step', cell: 18, revision: 0 }), undefined)
  }
  assert.deepEqual(before, checkpoint(t))
  for (const cell of [NaN, Infinity, -1, 25, 1.9, 16, 18, 0]) {
    assert.equal(t.play({ action: 'step', cell, revision: 0 }), undefined)
  }
  assert.equal(t.play({ action: 'cut', cell: 17, revision: 0 }), undefined)
  assert.deepEqual(checkpoint(t), before)
  act(t, { action: 'down' })
  act(t, { action: 'down' })
  const faded = checkpoint(t)
  assert.equal(t.play({ action: 'across', revision: 2 }), undefined)
  assert.deepEqual(checkpoint(t), faded)
  assert.ok(t.options().some((o) => o.action === 'rest'))
  close(t)
})
test('different seeds change the techniques offered, enemy positions and choices; repeated actions can lose', () => {
  const a = journey(317, 'read')
  assert.deepEqual(a, journey(317, 'read'))
  const b = journey(318, 'read')
  assert.notDeepEqual(a.route, b.route)
  assert.notDeepEqual(a.inputs, b.inputs)
  const idle = journey(317, 'idle')
  assert.equal(idle.outcome, 'dead')
  assert.equal(idle.damage, 9)
  assert.equal(journey(317, 'repeat').outcome, 'dead')
  assert.equal(journey(317, 'brush').outcome, 'dead')
  assert.equal(journey(319, 'ridge').outcome, 'won')
})
