import assert from 'node:assert/strict'

// Serialize the same values as the browser. Round-trip only the second run,
// keeping the first world alive as the independent, uninterrupted control.
export const snapshot = (run) => JSON.parse(JSON.stringify(run.snapshot()))

export function restoreTrials(firstSeed, play) {
  const [first = firstSeed, count = 24] = process.argv.slice(2).map(Number)
  assert.ok(
    Number.isSafeInteger(first) &&
      Number.isSafeInteger(count) &&
      first > 0 &&
      count > 0 &&
      first + count - 1 <= 999999,
    'use a positive first seed and count up to seed 999999',
  )
  for (let seed = first; seed < first + count; seed++) {
    let checks = 0,
      cursor,
      random = (seed ^ 0x44130a) >>> 0
    const trial = {
      seed,
      // Independent input generator. It cannot consume either game's dice.
      pick(size) {
        assert.ok(Number.isSafeInteger(size) && size > 0)
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0
        return Math.floor((random * size) / 2 ** 32)
      },
      at(position) {
        cursor = position
      },
      compare(control, resumed) {
        assert.deepEqual(snapshot(resumed), snapshot(control))
        checks++
      },
    }
    try {
      const result = play(trial)
      assert.ok(checks > 0)
      console.log(JSON.stringify({ seed, checks, ...result }))
    } catch (error) {
      console.error('Failed restore trial', { seed, cursor, checks })
      throw error
    }
  }
}
