import test from 'node:test'
import assert from 'node:assert/strict'
import { harbor, type Harbor } from './harbor'
import { deriveAbility, inspectAbility, scalar } from 'everlight-engine/gameplay'
import { rules, compileHarbor, plan } from './charter'
import { voyage } from './pilots'
import type { Lane } from './chart'
import { hulls } from './fleets'
const save = (h: Harbor) => JSON.parse(JSON.stringify(h.run.snapshot()))
const signal = (s: Harbor) => s.state.towers.map((t) => [t.id, s.targets(t).map((b) => b.id)])
const close = (h: Harbor) => {
  h.run.dispose()
  assert.ok(Object.values(h.api.resources()).every((n) => n === 0))
}
test('the selected lane, grant, cost, source, tag and velocity are traceable to an independently replaceable declaration', () => {
  const ebb = deriveAbility(rules, { kind: 'Effect', id: 'Return' }, 'Becalm', {
    op: 'replace',
    path: ['modifiers', 0, 'magnitude'],
    value: scalar(-1),
  })
  const gentle = deriveAbility(ebb, { kind: 'Ability', id: 'Ring' }, 'Ring.Soft', {
    op: 'replace',
    path: ['implementation', 'parameters', 'steps', 1, 'effect'],
    value: 'Becalm',
  })
  const calm = compileHarbor({
    ...gentle,
    actors: gentle.actors!.map((a) => ({
      ...a,
      grants: a.grants?.map((k) => (k === 'Ring' ? 'Ring.Soft' : k)) ?? [],
    })),
  })
  assert.equal(inspectAbility(calm.ir, { kind: 'Ability', id: 'Ring.Soft' }).root, 'Ring')
  assert.equal(inspectAbility(calm.ir, { kind: 'Effect', id: 'Becalm' }).root, 'Return')
  for (const compiled of [plan, calm, plan]) {
    const h = harbor(undefined, 73, compiled)
    h.start()
    for (let i = 0; i < 80; i++) h.tick()
    const first = h.state.fleet[0],
      d = first.d
    const target = h.api.actor('north')
    const noticed: string[] = []
    target.observe((n) => noticed.push(n.tag))
    assert.ok(h.ring('north'))
    const state = target.snapshot()
    assert.ok(noticed.includes('EffectAdded'))
    assert.equal(state.effects[0].sourceId, h.light.id)
    assert.equal(state.effects[0].definition, compiled === plan ? 'Return' : 'Becalm')
    assert.equal(state.tags['Tide.Returning'], 1)
    assert.equal(h.light.read('Echo'), 0)
    assert.equal(h.view('south'), 1)
    const flow = compiled === plan ? -1.35 : 0
    assert.equal(h.view('north'), flow)
    h.tick()
    assert.equal(first.d, d + flow * hulls[first.hull].speed * 0.05)
    assert.equal(h.events.find((e) => e.kind === 'ring')?.lane, 'north')
    close(h)
  }
})
test('one late command saves the lamp; the busiest crossing resumes with the same targets, burns, drops and costs', () => {
  const h = harbor()
  let restored: Harbor | undefined,
    other: Harbor | undefined,
    peak = 0
  const bell: Record<number, Record<number, Lane>> = {
    1: { 295: 'south' },
    2: { 153: 'south' },
    3: { 213: 'north', 364: 'south', 505: 'south' },
    4: { 288: 'north' },
    5: { 216: 'north', 296: 'north', 487: 'north' },
  }
  for (let level = 1; level <= 5; level++) {
    function deploy(s: Harbor) {
      const lots = [[], [2, 5], [2], [5], [4, 7], [3, 6, 4]][level]
      for (const spot of lots) {
        const old = s.towerAt(spot)
        assert.ok(
          s.order(
            old
              ? { op: 'upgrade', spot, id: old.id }
              : { op: 'build', spot, kind: spot === 2 ? 'fire' : 'bolt' },
          ),
        )
      }
      assert.ok(s.start())
    }
    deploy(h)
    if (restored) deploy(restored)
    for (let i = 0; i < 1700 && h.state.phase === 'sailing'; i++) {
      h.events.length = 0
      if (restored) restored.events.length = 0
      if (level === 5 && i === 487) other = harbor(save(h))
      const l = bell[level][i]
      if (l) {
        assert.ok(h.ring(l))
        if (restored) assert.ok(restored.ring(l))
        if (other) assert.ok(h.events.some((e) => e.kind === 'crown'))
      }
      h.tick()
      if (other) other.tick()
      if (restored) {
        restored.tick()
        assert.deepEqual(restored.events, h.events)
        if (i % 50 === 0) assert.deepEqual(signal(restored), signal(h))
      }
      peak = Math.max(peak, h.state.fleet.length)
      if (h.run.tick === 53850000) {
        assert.equal(h.state.fleet.length, 22)
        restored = harbor(save(h))
        assert.deepEqual(signal(restored), signal(h))
        assert.deepEqual(save(restored), save(h))
      }
    }
    if (restored) assert.deepEqual(save(restored), save(h))
  }
  assert.equal(peak, 22)
  assert.equal(h.state.phase, 'victory')
  assert.equal(h.light.read('Health'), 8)
  assert.equal(h.state.kills, 109)
  assert.ok(other && restored)
  for (let i = 0; i < 900 && !other.terminal(); i++) other.tick()
  assert.equal(other.state.phase, 'loss')
  assert.equal(other.state.lastBreach, 'whale')
  assert.equal(other.state.kills, 108)
  for (const s of [h, other, restored]) close(s)
})
test('two different defences survive all five watches, while an empty sea and a repeated single-target build fall', () => {
  for (const style of ['idle', 'repeat', 'crossfire', 'lens'] as const) {
    const a = voyage(73, style, true),
      b = voyage(73, style, true)
    assert.deepEqual(a, b)
    assert.equal(a.outcome, style === 'idle' || style === 'repeat' ? 'loss' : 'victory')
  }
})

test('the same investment on an outer reef holds the first watch but leaves two fast ships uncovered on the second', () => {
  const initial = harbor()
  const shared = save(initial)
  close(initial)
  function defend(spot: number) {
    const h = harbor(shared)
    assert.ok(h.order({ op: 'build', spot, kind: 'fire' }))
    assert.ok(h.order({ op: 'build', spot: 5, kind: 'bolt' }))
    const result = []
    for (const at of [295, 153]) {
      if (h.state.watch === 1) {
        assert.ok(h.order({ op: 'upgrade', spot, id: h.towerAt(spot)!.id }))
      }
      assert.ok(h.start())
      for (let step = 0; step < 900 && h.state.phase === 'sailing'; step++) {
        if (step === at) assert.ok(h.ring('south'))
        h.tick()
      }
      assert.equal(h.state.phase, 'plan')
      result.push([h.light.read('Health'), h.state.kills, h.state.bells, h.light.read('Silver')])
    }
    close(h)
    return result
  }
  const sheltered = defend(2)
  const exposed = defend(0)
  assert.deepEqual(sheltered[0], exposed[0])
  assert.deepEqual(sheltered[1], [8, 25, 2, 69])
  assert.deepEqual(exposed[1], [6, 23, 2, 63])
})

test('the 27-ship crossing restores the cooldown and chooses a moving target at fire time', () => {
  // In the 73–84 balance runs this opening, with the mortar on the south
  // reef, has a larger third watch than the northern opening above.
  const h = harbor()
  const upgrade = (spot: number) => assert.ok(h.order({ op: 'upgrade', spot, id: h.towerAt(spot)!.id }))
  const sail = (step: number) => {
    assert.ok(h.start())
    for (let i = 0; h.state.phase === 'sailing' && i < 900; i++) {
      if (i === step) assert.ok(h.ring('south'))
      h.tick()
    }
    assert.equal(h.state.phase, 'plan')
  }
  assert.ok(h.order({ op: 'build', kind: 'fire', spot: 5 }))
  assert.ok(h.order({ op: 'build', kind: 'bolt', spot: 2 }))
  sail(350)
  upgrade(5)
  sail(191)
  upgrade(2)
  assert.ok(h.start())
  for (let i = 0; i < 172; i++) h.tick()
  assert.equal(h.run.tick, 56_800_000)
  assert.equal(h.state.fleet.length, 27)
  assert.ok(h.pause())
  h.events.length = 0
  const copy = harbor(save(h))
  assert.equal(copy.events.length, 0)
  const remaining = (s: Harbor) =>
    [...s.state.towers, ...s.state.fleet].flatMap(({ id }) =>
      s
        .actor(id)
        .snapshot()
        .effects.map((e) => [id, e.definition, e.remaining]),
    )
  assert.deepEqual(remaining(copy), remaining(h))
  assert.deepEqual(
    remaining(copy).map(([id, effect, seconds]) => [id, effect, Math.round(Number(seconds) * 1000)]),
    [
      [5, 'Reload.bolt.T1', 350],
      [35, 'Split', 1150],
      [37, 'Split', 1700],
      [39, 'Split', 2250],
      [43, 'Split', 2800],
    ],
  )
  for (const s of [h, copy]) {
    assert.deepEqual(signal(s), [
      [4, []],
      [5, [45]],
    ])
    assert.deepEqual([s.light.read('Health'), s.light.read('Silver'), s.light.read('Echo')], [8, 31, 4])
    assert.ok(s.pause())
  }
  let shot = false
  for (let i = 172; i < 646; i++) {
    const lane = i === 188 || i === 456 ? 'north' : i === 268 ? 'south' : undefined
    for (const s of [h, copy]) {
      s.events.length = 0
      if (lane) assert.ok(s.ring(lane))
      s.tick()
    }
    assert.deepEqual(copy.events, h.events)
    assert.deepEqual(copy.state.fleet, h.state.fleet)
    const bolt = copy.events.find((e) => e.kind === 'bolt')
    if (!shot && bolt) {
      // The closest ship at the checkpoint has moved out of range.
      assert.deepEqual([copy.run.tick, bolt.source, bolt.target, bolt.value], [57_150_000, 5, 47, 29])
      shot = true
    }
  }
  assert.ok(shot)
  assert.equal(copy.state.phase, 'plan')
  assert.equal(copy.state.watch, 3)
  assert.deepEqual(save(copy), save(h))
  close(copy)
  close(h)
})
