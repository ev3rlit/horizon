import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ref } from 'everlight-engine/composition'
import { bakeAbilities, giraffeAbilities, servingsPerAdult } from './abilities.ts'

// Reach each row through the original event stream. A fresh run for each
// outgoing edge checks the bake independently of withInitial and its row IDs.
test('Every reachable action, rejection and result matches a live Everlight game', () => {
  const plan = giraffeAbilities()
  const { edges, targets, adults } = bakeAbilities()
  const events = ['graze', 'bite', 'interrupt', 'release', 'jump', 'land', 'evolve', 'settle', 'mature']
  assert.deepEqual(Object.keys(edges).sort(), [...events].sort())
  assert.equal(targets.length, 51)
  for (const name of events) assert.equal(edges[name].length, targets.length)
  const columns = ['mode', 'meals', 'adult'].map((k) => ref('Giraffe', k))
  const ids = new Map()
  const paths = new Map([[0, []]])
  function compare(run, row) {
    const values = columns.map((col) => run.read(col))
    const key = values.join(',')
    if (!ids.has(key)) ids.set(key, row)
    assert.equal(ids.get(key), row)
    assert.equal(values[1] / servingsPerAdult, targets[row])
    assert.equal(values[2], adults[row])
  }
  for (const [row, path] of paths) {
    for (const name of events) {
      const run = plan.create()
      try {
        for (const event of path) run.send(event)
        compare(run, row)
        const next = edges[name][row]
        const result = run.trySend(name)
        if (!result.ok) {
          assert.equal(result.error.code, 'ability.busy')
          assert.equal(next, -1)
          compare(run, row)
        } else {
          assert.ok(next >= 0 && next < targets.length)
          compare(run, next)
          if (!paths.has(next)) paths.set(next, [...path, name])
        }
      } finally {
        run.dispose()
      }
    }
  }
  assert.equal(paths.size, targets.length)
  assert.equal(ids.size, targets.length)
})

test('Changing the meal count changes the rules, and restoring it gives an identical bake', () => {
  const original = bakeAbilities()
  const half = bakeAbilities(4)
  for (const [table, amount] of [
    [original, 1 / 8],
    [half, 1 / 4],
  ]) {
    const grazing = table.edges.graze[0]
    const chewing = table.edges.bite[grazing]
    assert.equal(table.targets[chewing], amount)
    assert.equal(table.edges.bite[chewing], -1)
    assert.equal(table.edges.jump[table.edges.jump[grazing]], -1)
  }
  assert.deepEqual(bakeAbilities(), original)
  for (const n of [0, -1, 1.2, NaN, Infinity]) assert.throws(() => bakeAbilities(n), RangeError)
})
