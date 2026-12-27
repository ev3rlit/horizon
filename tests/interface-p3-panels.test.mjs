import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { panelSample } from '../scripts/interface-intent/p3-panels.mjs'

test('P3-A · the 04A handoff separates layout updates, real generation calls and stale admission', () => {
  const path = new URL('../docs/measurements/interface-intent/p3-03/panels.json', import.meta.url)
  const stages = []
  const result = panelSample({
    beforeMove: () => stages.push('start'),
    afterSubmit: () => stages.push('end'),
  })
  assert.deepEqual(stages, ['start', 'end'])
  assert.deepEqual(result, JSON.parse(readFileSync(path, 'utf8')))
  const { initial, moves, edit } = result
  assert.equal(moves.length, 8)
  let previous = initial
  for (const [i, move] of moves.entries()) {
    assert.deepEqual(move.position, [(i + 1) * 8, 8])
    assert.equal(move.layout, previous.layout + 1)
    assert.equal(move.delta, move.generations - previous.generations)
    assert.equal(move.generations, initial.generations)
    previous = move
  }
  assert.equal(result.moveGenerations, previous.generations - initial.generations)
  assert.equal(result.editGenerations, edit.generations - previous.generations)
  assert.deepEqual([result.moveGenerations, result.editGenerations, result.stale], [0, 1, 'conflict'])
  assert.deepEqual([result.requests, result.reserved.coin, result.spent.coin], [0, 0, 0])
})
