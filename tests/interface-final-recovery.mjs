// node --import tsx --test tests/interface-final-recovery.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'everlight-engine/composition'
import { openHud } from '../examples/interface-intent/hud.ts'
import { openLiveExample } from '../examples/interface-intent/live.ts'
import { openPlannedScout } from '../examples/interface-intent/planned-scout.ts'
import { compileRecovery } from '../examples/interface-intent/scout-domain.ts'

for (const action of ['button', 'Enter', 'Space', 'pad', 'structured']) {
  test('B02 · replay a ' + action + ' activation across connections and a display change', (t) => {
    const game = openLiveExample()
    const { host, ids, scout } = game
    const session = host.attach('Ada')
    const remote = host.attach('Ada').connection
    const id = ids.scout
    let serial = 0
    const hud = openHud(session.connection, { inputId: () => 'in-k' + ++serial })
    t.after(() => {
      hud.close()
      game.close()
    })
    assert.ok(hud.list().ok)
    const initial = hud.read(id).value
    assert.deepEqual([initial.values.hp, initial.condition, hud.frame().ratio], [799, false, 0.799])
    const request = { op: 'run', id, basis: initial.basis, action: 'potion', inputId: 'in-k1', value: 1 }
    const activate = () => {
      if (action === 'button') return hud.button('potion', 1)
      if (action === 'structured') return remote.call(request)
      if (action === 'pad') return hud.pad(true)
      return hud.key(action, true)
    }
    const receipt = activate()
    assert.equal(receipt.value.status, 'applied')
    hud.configure({ language: 'en', fontSize: 26, muted: true, reducedMotion: true })
    if (action !== 'button' && action !== 'structured') assert.equal(activate(), undefined)
    assert.deepEqual(remote.call(request), receipt)
    assert.equal(remote.call({ ...request, action: 'spell' }).error.code, 'interface.conflict')
    assert.equal(hud.button('potion', 1, true), undefined)
    const after = hud.read(id).value
    assert.equal(after.condition, true)
    assert.deepEqual(after.values, { hp: 829, maxHp: 1000, potions: 1, mana: 1 })
    assert.deepEqual(
      scout.receipts[0].value.outputs.map((o) => o.name),
      ['consumed', 'healed'],
    )
    session.authenticate('Bo')
    assert.equal(hud.frame().text, '')
    assert.equal(session.connection.call(request).ok, false)
    assert.equal(scout.receipts.length, 1)
  })
}

test('B03/B08 · compare forecasts to arithmetic and every accepted plan to a direct battle', async () => {
  let applied = 0,
    rejected = 0
  for (const initial of [40, 49, 50, 51, 60, 75, 79]) {
    const { world } = compileRecovery({ initial })
    for (const damage of [[], [1], [5, 1], [10, 5], [29]]) {
      const hp = damage.reduce((left, hit) => left - hit, initial)
      for (const order of [
        ['potion', 'spell'],
        ['spell', 'potion'],
      ]) {
        const scout = openPlannedScout(initial)
        const before = scout.state(),
          seen = []
        try {
          scout.port.subscribe(({ commit }) => seen.push(commit))
          scout.replaceDamage(damage)
          const prediction = scout.compare({ order })
          assert.deepEqual(prediction.candidates.map((row) => row.id).sort(), ['potion', 'spell'])
          for (const row of prediction.candidates) {
            const expected = hp + (row.id === 'potion' ? 30 : 40)
            assert.equal(row.hp, expected)
            assert.equal(row.satisfied, expected >= 80)
            if (row.id === 'spell') assert.equal(row.reason, 'limit')
          }
          const allowed = hp + 30 >= 80
          assert.equal(prediction.selected, allowed ? 'potion' : undefined)
          assert.deepEqual(before, scout.state())
          assert.equal(scout.approve(), allowed)
          if (!allowed) {
            assert.equal(await scout.apply(), 'rejected')
            assert.deepEqual(scout.state(), before)
            assert.deepEqual(seen, [0])
            rejected++
            continue
          }
          assert.equal(await scout.apply(), 'applied')
          assert.equal(await scout.apply(), 'applied')
          const direct = world.create()
          try {
            for (const hit of damage) assert.deepEqual(direct.run.send('change', -hit), [])
            assert.equal(direct.run.read(ref('Scout', 'hp')), hp)
            const command = direct.act('potion')
            assert.ok(command.ok)
            const after = scout.state()
            for (const key of ['hp', 'potions', 'mana']) {
              assert.equal(after[key], direct.run.read(ref('Scout', key)))
            }
            assert.deepEqual(
              after.events,
              command.value.outputs.map((x) => x.name),
            )
            assert.deepEqual(seen, [0, 1])
            applied++
          } finally {
            direct.run.dispose()
          }
        } finally {
          scout.close()
        }
      }
    }
  }
  assert.deepEqual([applied, rejected], [30, 40])
})
