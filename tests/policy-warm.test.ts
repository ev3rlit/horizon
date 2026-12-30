import assert from 'node:assert/strict'
import test from 'node:test'
import { Histories, adaptive, type Choice } from '../packages/engine/src/execution/policy-history.js'

function series(max = 4) {
  const log = new Histories()
  const next = (free = max) => adaptive(max, free, log.peek('plan'))
  const recheck = (free = max) => log.recheck('plan', next(free))
  const warm = { width: max, reason: 'warm' }
  const append = (price: number, launched = 0, choice: Choice = next(), skip?: string) => {
    const observation = log.begin('plan', choice)
    const n = choice.width
    observation.finish(price, skip, { launched, reused: n - launched, activeSlots: n })
    return observation.view()
  }
  return { log, next, recheck, warm, append }
}

test('only distinct initial samples with a complete startup and a reused winner qualify', () => {
  // Include a non-power-of-two maximum. A later, slower sample must not
  // erase the fact that the winning width was reused.
  const h = series(9)
  for (const [cost, starts] of [
    [100, 9],
    [90, 0],
    [30, 0],
    [40, 0],
    [50, 0],
  ]) {
    assert.equal(h.recheck(), false)
    h.append(cost, starts)
  }
  assert.equal(h.next().width, 2)
  assert.equal(h.recheck(5), false)
  assert.equal(h.recheck(0), false)
  assert.equal(h.recheck(), true)
  h.append(32) // not enough matching idle ports
  assert.equal(h.recheck(), false)
  for (const [start, serial, small] of [
    [3, 70, 0],
    [0, 70, 0],
    [4, 10, 0],
    [4, 70, 1],
    [4, 70, 2],
  ]) {
    const entry = series()
    entry.append(100, start)
    entry.append(serial)
    entry.append(40, small)
    assert.equal(entry.recheck(), false)
  }
})

test('a failed or concurrent recheck cannot replace a score or consume a valid sample', () => {
  const { append, log, recheck, warm } = series()
  const initial = [append(100, 4), append(70), append(40)]
  const before = initial[2].scores
  const writing = log.begin('plan', warm)
  assert.equal(recheck(), false)
  const concurrent = append(1, 0, warm)
  assert.equal(concurrent.learning, 'concurrent')
  writing.finish(0, 'failure')
  assert.equal(recheck(), true)
  for (const skip of ['failure', 'cleanup', 'empty', undefined]) {
    const result = append(0, 0, warm, skip)
    assert.equal(result.learning, skip ?? 'invalid-time')
    assert.deepEqual(result.scores, before)
    assert.equal(recheck(), true)
  }
  assert.equal(append(20, 0, warm).scores[4], 20)
  assert.deepEqual(initial[2].scores, { 0: 70, 2: 40, 4: 100 })
  assert.equal(recheck(), false)
})

test('a slow or tied warm sample keeps the incumbent and normal probing resumes after eight holds', () => {
  for (const price of [40, 65]) {
    const { append, recheck, next, warm } = series()
    append(100, 4)
    append(70)
    append(40)
    assert.equal(append(price, 0, warm).winner, 2)
    for (let i = 0; i < 8; i++) {
      assert.deepEqual(next(), { width: 2, reason: 'hold' })
      assert.equal(recheck(), false)
      append(40)
    }
    assert.deepEqual(next(), { width: 0, reason: 'probe' })
  }
})

test('a mixed launch never resets a score and a warm challenger must win twice', () => {
  for (const starts of [0, 1]) {
    const { append, next, warm } = series()
    append(100, 4)
    append(70)
    append(40)
    const first = append(35, starts, warm)
    assert.equal(first.scores[4], starts ? 84 : 35)
    assert.equal(first.winner, 2)
    assert.equal(next().width, 2)
    assert.equal(append(40).winner, starts ? 2 : 4)
    if (!starts) assert.equal(append(43).scores[4], 37)
  }
})
