import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as composition from 'everlight-engine/composition'
import {
  abilityGame,
  abilitySelection,
  bakeAbilities,
  giraffeAbilities,
  selectedAbilities,
} from './abilities.ts'

// Reach each row through the original event stream. A fresh run for each
// outgoing edge checks the bake independently of withInitial and its row IDs.
for (const [servings, states, accepted, rejected] of [
  [8, 51, 171, 288],
  [4, 31, 107, 172],
]) {
  test(
    'Replay every original and selected action, rejection and result for ' + servings + ' meals',
    () => {
      const original = giraffeAbilities(servings)
      const selection = abilitySelection(original.ir)
      assert.deepEqual(selection.providers, [])
      assert.equal(selection.variants[0].choices[0].full, false)
      const selected = selectedAbilities(servings)
      const table = bakeAbilities(servings, selected)
      assert.deepEqual(table, bakeAbilities(servings, original))
      const { edges, targets, adults } = table
      const events = [
        'graze',
        'bite',
        'interrupt',
        'release',
        'jump',
        'land',
        'evolve',
        'settle',
        'mature',
      ]
      assert.deepEqual(Object.keys(edges).sort(), [...events].sort())
      assert.equal(targets.length, states)
      for (const name of events) assert.equal(edges[name].length, states)
      const columns = ['mode', 'meals', 'adult'].map((k) => composition.ref('Giraffe', k))
      const ids = new Map()
      const paths = new Map([[0, []]])
      let yes = 0,
        no = 0
      function compare(run, row) {
        const values = columns.map((col) => run.read(col))
        const key = values.join(',')
        if (!ids.has(key)) ids.set(key, row)
        assert.equal(ids.get(key), row)
        assert.equal(values[1] / servings, targets[row])
        assert.equal(values[2], adults[row])
        return values
      }
      for (const [row, path] of paths) {
        for (const name of events) {
          const live = original.create(),
            linked = selected.create()
          try {
            for (const event of path) assert.deepEqual(linked.send(event), live.send(event))
            assert.deepEqual(compare(linked, row), compare(live, row))
            const next = edges[name][row]
            const result = live.trySend(name)
            assert.deepEqual(linked.trySend(name), result)
            if (!result.ok) {
              no++
              assert.equal(result.error.kind, 'rejection')
              assert.equal(result.error.code, 'ability.busy')
              assert.equal(next, -1)
            } else {
              yes++
              assert.deepEqual(result.value, [])
              assert.ok(next >= 0 && next < states)
              if (!paths.has(next)) paths.set(next, [...path, name])
            }
            const expected = result.ok ? next : row
            assert.deepEqual(compare(linked, expected), compare(live, expected))
          } finally {
            live.dispose()
            linked.dispose()
          }
        }
      }
      assert.deepEqual([paths.size, ids.size, yes, no], [states, states, accepted, rejected])
    },
  )
}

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

function changeBite(edit) {
  const source = structuredClone(abilityGame())
  const rule = source.entities[0].rules.find(({ trigger }) => trigger.name === 'bite')
  const steps = rule.effects[0].effects[0].effects
  edit(rule, steps)
  return composition.compileGame(source)
}
test('Reject a transition that silently depends on the default payload', () => {
  const { edges, targets } = bakeAbilities()
  assert.equal(targets[edges.bite[edges.graze[0]]], 0.125)
  const plan = changeBite((_, steps) => {
    steps[2].value = composition.payload()
  })
  const run = plan.create()
  try {
    run.send('graze')
    run.send('bite', 2)
    assert.equal(run.read(composition.ref('Giraffe', 'meals')) / 8, 0.25)
  } finally {
    run.dispose()
  }
  assert.throws(() => bakeAbilities(8, plan), /Unsupported ability input: payload/)
})

test('Reject clocks, payload guards, time continuations, unknown states and external emissions', () => {
  for (const [edit, reason] of [
    [
      (_, steps) => {
        steps[2].value = composition.add(1, composition.gameTick())
      },
      /input: gameTick/,
    ],
    [
      (_, steps) => {
        steps[0].condition = composition.equals(composition.payload(), 1)
      },
      /input: payload/,
    ],
    [
      (rule) => {
        rule.effects.push(composition.wait(composition.seconds(1)))
      },
      /effect: wait/,
    ],
    [
      (_, steps) => {
        steps.push(composition.emit('notice'))
      },
      /effect: emit/,
    ],
    [
      (_, steps) => {
        steps[1].value = 6
      },
      /Unexpected ability state/,
    ],
    [
      (rule) => {
        rule.trigger = composition.every(composition.seconds(1))
      },
      /external ability event/,
    ],
  ]) {
    const plan = changeBite(edit)
    assert.throws(() => bakeAbilities(8, plan), reason)
  }
})
