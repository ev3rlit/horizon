import assert from 'node:assert/strict'
import test from 'node:test'
import { harbor, threatByLane } from './game'
import { hulls, lanes, watches } from './content'

function check(arrivals: Parameters<typeof threatByLane>[0]) {
  const expected = lanes
    .flatMap((lane) => {
      const hp = arrivals.filter((b) => b.lane === lane).map((b) => hulls[b.hull].hp)
      const totalHp = hp.reduce((n, value) => n + value, 0)
      return hp.length
        ? [
            {
              lane,
              enemies: hp.length,
              totalHp,
              averageHp: totalHp / hp.length,
              strongestHp: Math.max(...hp),
            },
          ]
        : []
    })
    .sort((a, b) => b.totalHp - a.totalHp)
  assert.deepEqual(threatByLane(arrivals), expected)
}

test('lane threat matches the independent pilot calculation for every formation and empty water', () => {
  for (const { entries } of watches)
    check(entries.map(({ lane, unit, at }) => ({ lane, hull: unit, at })))
  check([])
  check([
    { lane: 'south', hull: 'kite', at: 1 },
    { lane: 'north', hull: 'kite', at: 2 },
  ])
})
test('the HUD and pilot read the same seeded arrivals, including reversed routes', () => {
  for (const seed of [1, 73, 97]) {
    const h = harbor(undefined, seed)
    try {
      for (let wave = 0; wave < watches.length; wave++) {
        h.state.watch = wave
        check(h.arrivals)
        assert.deepEqual(h.threats, threatByLane(h.arrivals))
      }
    } finally {
      h.run.dispose()
    }
  }
})
