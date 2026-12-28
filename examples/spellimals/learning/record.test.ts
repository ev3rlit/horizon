import { resume } from '../journey'
import { draft } from './draft'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reference, verifyFinal, verifyRows } from './record'
import { createHost, take, type RecordRow } from './host'
import { space } from './task'
import { fileURLToPath } from 'node:url'

test('P5-A independent final and first/middle/last damage checks', () => {
  const game = reference(8)
  assert.deepEqual(verifyFinal(game), [8, 2, 0, 1])
  for (const i of [0, 2, 3, 4]) {
    const tampered = structuredClone(game)
    const target = i === 4 ? tampered.verdict : tampered.log.turns[i]
    target.damage[0]++
    assert.throws(() => verifyFinal(tampered), new RegExp(i === 4 ? 'Round 5' : 'round ' + (i + 1)))
  }
  const wrong = structuredClone(game)
  wrong.actions[0] = 0
  assert.throws(() => verifyFinal(wrong), /Action order/)
  wrong.actions = game.actions
  wrong.party.dusk.units[0].stats.health++
  assert.throws(() => verifyFinal(wrong), /roster/)
  assert.deepEqual(verifyFinal(game), [8, 2, 0, 1])
})
test('P5-A bare Node rescores both forks, ignores the preparation result and rejects missing rounds', () => {
  const pairs = [reference(8), reference(0)]
  const run = (value: unknown) =>
    execFileSync(process.execPath, [fileURLToPath(new URL('./rescore.mjs', import.meta.url)), '-'], {
      input: JSON.stringify(value),
      stdio: ['pipe', 'pipe', 'pipe'],
    }).toString()
  for (const [i, r] of pairs.entries()) {
    const expected = { seed: 47341, id: r.id, original: [-0.9, -0.7][i], revised: -1 }
    assert.deepEqual(JSON.parse(run(r)), expected)
    r.log.turns[0].outcome = 'dawn'
    assert.deepEqual(JSON.parse(run(r)), expected)
    r.log.turns.pop()
    assert.throws(() => run(r))
  }
})
test('P5-A reject duplicate, altered or incomplete serial event streams', async () => {
  const rows: RecordRow[] = []
  const host = createHost({ serial: true, record: (r) => rows.push(r) })
  try {
    const api = host.sessions
    const { session, tokens } = take(api.openSession({ space, slots: ['A'] }))
    let token = take(
      await api.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed: 47341 }] }),
    ).rows[0].token
    for (const [i, a] of [8, 2, 0, 1].entries()) {
      token = take(await api.stepBatch({ session, request: i + 2, rows: [{ token, actions: [a] }] }))
        .rows[0].token
    }
    take(await api.closeSession(session))
  } finally {
    await host.close()
  }
  assert.equal(verifyRows(rows).steps, 4)
  assert.throws(() => verifyRows(rows.slice(0, 4)), /Unfinished/)
  assert.throws(() => verifyRows([rows[0], ...rows]), /request/)
  const copy = structuredClone(rows)
  copy[2].event.point.reward = 42
  assert.throws(() => verifyRows(copy), /request 3/)
})
test('04 fixture keeps the four rehearsal games and original decisions', () => {
  const fixed = JSON.parse(readFileSync(new URL('./four.json', import.meta.url), 'utf8'))
  assert.equal(fixed.length, 4)
  for (const [i, r] of fixed.entries()) {
    assert.equal(r.seed, 110000 + i)
    const game = resume(r.log)
    assert.equal(verifyFinal({ ...r, party: game.party }).length, 4)
    for (const [j, action] of r.actions.entries()) {
      assert.equal(draft(resume({ ...r.log, turns: r.log.turns.slice(0, j) })).auto, action)
    }
  }
})
