import test from 'node:test'
import assert from 'node:assert/strict'
import { accept, activate, openDesk, roster, stats, tagged, type Troop } from './arsenal'
import { battle, type Battle } from './battle'
import { clear, distance, floor, pads, point, waypoint } from './board'

function advance(g: Battle, steps: number) {
  for (let i = 0; i < steps && g.winner === undefined; i++) g.step()
}

for (const kind of ['Stapler', 'Pencil'] as const)
  test(kind + ' consumes loads, rejects repeated attacks, refills only after the event delay', (t) => {
    const { run, recruit, bases } = openDesk()
    t.after(() => run.dispose())
    const u = recruit(kind),
      v = bases[1],
      s = stats[kind]
    const hit = () => activate(u, 'Attack.' + kind, v)
    for (let i = 0; i < s.load; i++) {
      run.advanceTo(i * 2)
      assert.ok(hit())
      assert.equal(hit(), false)
      assert.equal(u.read('Load'), s.load - i - 1)
    }
    run.advanceTo(10)
    assert.equal(hit(), false)
    accept(u.send({ tag: 'Action.Empty' }))
    assert.ok(tagged(u, 'State.Refill'))
    run.advanceTo(11.9)
    assert.equal(u.read('Load'), 0)
    run.advanceTo(12.6)
    assert.equal(u.read('Load'), s.load)
    assert.ok(hit())
  })

test('rubber loses armor per hit, soak expires, paper takes siege damage', (t) => {
  const { run, recruit, bases } = openDesk()
  t.after(() => run.dispose())
  const rubber = recruit('Eraser'),
    gun = recruit('Stapler'),
    scissors = recruit('Scissors')
  assert.ok(activate(gun, 'Attack.Stapler', rubber))
  assert.deepEqual([rubber.read('Health'), rubber.read('Armor')], [154, 8])
  accept(rubber.apply('Soak'))
  assert.equal(rubber.read('Armor'), 4)
  run.advanceTo(4)
  assert.equal(rubber.read('Armor'), 8)
  assert.ok(activate(scissors, 'Attack.Scissors', bases[1]))
  assert.equal(bases[1].read('Health'), 380)
  accept(bases[1].apply('Soak'))
  run.advanceTo(6)
  assert.ok(activate(scissors, 'Attack.Scissors', bases[1]))
  assert.equal(bases[1].read('Health'), 336)
})
test('capture blocks attacks and charge until cut or expiry', (t) => {
  const { run, recruit } = openDesk()
  t.after(() => run.dispose())
  const binder = recruit('Binder'),
    pencil = recruit('Pencil'),
    scissors = recruit('Scissors')
  const bind = () => activate(binder, 'Attack.Binder', pencil)
  assert.ok(bind())
  assert.ok(tagged(pencil, 'State.Bound'))
  assert.equal(activate(pencil, 'Charge'), false)
  assert.equal(activate(pencil, 'Attack.Pencil', binder), false)
  assert.ok(activate(scissors, 'Cut', pencil))
  assert.equal(tagged(pencil, 'State.Bound'), false)
  assert.ok(activate(pencil, 'Charge'))
  assert.ok(tagged(pencil, 'State.Dash'))
  run.advanceTo(3)
  assert.ok(bind())
  run.advanceTo(4.6)
  assert.equal(tagged(pencil, 'State.Bound'), false)
})

test('resource point grants and revokes Gather on entering and leaving the order', (t) => {
  const g = battle()
  t.after(g.dispose)
  const u = g.units.find((u) => !u.side && u.kind === 'Clip')!
  const grants = () => u.actor.readGrants({ definition: 'Gather' }).length
  assert.equal(grants(), 0)
  g.command([u], pads[0])
  advance(g, 40)
  assert.equal(grants(), 1)
  assert.equal(g.bases[0].read('Stock'), 71)
  advance(g, 40)
  assert.equal(g.bases[0].read('Stock'), 79)
  g.command([u], point(-6, -1))
  advance(g, 1)
  assert.equal(grants(), 0)
  advance(g, 50)
  assert.equal(g.bases[0].read('Stock'), 79)
})
for (const k of roster)
  test(k + ' production debits once, shares a lock and spawns once', (t) => {
    const g = battle()
    t.after(g.dispose)
    const make = (kind: Troop) => g.produce(0, kind)
    assert.ok(make(k))
    assert.equal(make('Clip'), false)
    assert.equal(g.bases[0].read('Stock'), 65 - stats[k].cost)
    advance(g, 59)
    assert.equal(g.count(0), 6)
    advance(g, 2)
    assert.equal(g.count(0), 7)
    assert.equal(g.units.at(-1)?.kind, k)
    if (k === 'Scissors') assert.equal(make(k), false)
  })
test('deterministic siege win, terminal freeze, fresh match and idle loss against the AI', () => {
  const fight = (attack: boolean) => {
    const g = battle()
    try {
      assert.equal(g.tick, 0)
      assert.equal(g.bases[0].read('Stock'), 65)
      if (attack) {
        g.produce(0, 'Scissors')
        advance(g, 70)
        g.command(
          g.units.filter((u) => !u.side && u.kind !== 'HQ'),
          g.hq[1],
          g.hq[1],
        )
      }
      advance(g, 2400)
      assert.equal(g.winner, attack ? 0 : 1)
      const end = g.tick
      g.step()
      assert.equal(g.tick, end)
      assert.equal(g.produce(0, 'Clip'), false)
      return end
    } finally {
      g.dispose()
    }
  }
  assert.equal(fight(true), fight(true))
  fight(false)
})
test('all ordered pairs of grid points remain reachable around overlapping props', () => {
  const grid = []
  for (let x = -13; x <= 13; x += 2) for (let z = -7; z <= 7; z += 2) grid.push(floor(point(x, z)))
  for (const a of grid)
    for (const b of grid) {
      let p = a
      for (let i = 0; i < 15 && distance(p, b) > 0.01; i++) {
        const step = waypoint(p, b)
        assert.ok(clear(p, step))
        p = step
      }
      assert.ok(distance(p, b) <= 0.01)
    }
})
