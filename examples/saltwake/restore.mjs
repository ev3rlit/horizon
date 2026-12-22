import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkpoint, reference, restoreTrials } from '../../scripts/restore-trials.mjs'
import { harbor, preview, upgradeSave } from './game.ts'
import { buildings, lanes, reefs, watches } from './content.ts'

const control = await reference(
  new URL('./game.ts', import.meta.url),
  new URL('./harbor.ts', import.meta.url),
)
const { voyage } = await reference(new URL('./pilots.ts', import.meta.url))

// Pin the source when verifying the c91ea6e5–722a6014 release. Other historical
// checkouts can still be exercised without the release-specific assertion.
if (process.env.EVERLIGHT_BASELINE_RELEASE === '722a6014') {
  const old = control.harbor()
  try {
    old.start()
    old.tick()
    const original = JSON.parse(JSON.stringify(old.run.snapshot()))
    const hash = createHash('sha256').update(JSON.stringify(original.game)).digest('hex')
    assert.equal(hash, '136b24b2bfd6ab377bba0d42016428b77c8e6ce9c001d65369fff79a93611f23')
    const before = structuredClone(original)
    const migrated = upgradeSave(original)
    assert.notEqual(migrated, original)
    assert.deepEqual(original, before)
    assert.equal(upgradeSave(migrated), migrated)
    const parameters = original.game.processors.find((p) => p.id === 'Harbor').parameters
    parameters.program.data.base.x++
    assert.equal(upgradeSave(original), original)
    assert.throws(() => harbor(original))
  } finally {
    old.run.dispose()
  }
}

// Early versions exported preview from a separate file. When both game
// modules expose it, exercise quotes before any branch is reloaded.
if (process.env.EVERLIGHT_BASELINE && control.preview) {
  for (const seed of [73, 973, 996]) compareForecasts(seed)
}

function compareForecasts(seed) {
  const original = control.harbor(undefined, seed)
  const current = harbor(undefined, seed)
  function inspect() {
    const orders = lanes.map((lane) => ({ op: 'ring', lane }))
    for (const spot of reefs.keys()) {
      const tower = original.towerAt(spot)
      for (const kind of buildings) orders.push({ op: 'build', spot, kind })
      if (tower)
        for (const op of ['sell', 'upgrade', 'priority']) {
          orders.push({ op, spot, id: tower.id }, { op, spot, id: tower.id + 50 })
        }
    }
    const before = current.run.snapshot()
    for (const order of orders) {
      assert.deepEqual(current.quote(order), original.quote(order))
      assert.deepEqual(preview(current, order), control.preview(original, order))
    }
    assert.deepEqual(current.run.snapshot(), before)
  }
  try {
    inspect()
    for (const h of [original, current]) {
      assert.ok(h.order({ op: 'build', kind: 'fire', spot: 2 }))
      assert.ok(h.order({ op: 'build', kind: 'lens', spot: 5 }))
      assert.ok(h.start())
      for (let i = 0; i < 145; i++) h.tick()
    }
    inspect()
    for (const h of [original, current]) assert.ok(h.pause())
    inspect()
    for (const h of [original, current]) assert.ok(h.ring('north'))
    inspect()
  } finally {
    original.run.dispose()
    current.run.dispose()
  }
}

restoreTrials(973, ({ seed, pick, at, compare }) => {
  const style = seed % 3 === 0 ? 'crossfire' : 'lens'
  const { orders, outcome } = voyage(seed, style, true)
  const live = control.harbor(undefined, seed)
  let resumed = harbor(undefined, seed)
  const consume = () => assert.deepEqual(resumed.events.splice(0), live.events.splice(0))
  const aim = (h) => h.state.towers.map((t) => [t.id, h.targets(t).map((ship) => ship.id)])
  function reload() {
    consume()
    const previous = resumed.run
    const original = JSON.parse(JSON.stringify(live.run.snapshot()))
    const migrated = { snapshot: () => upgradeSave(original) }
    // Check all state before replacing the branch, then exercise the original
    // on-disk format through the same loader as the browser.
    const checked = checkpoint(migrated, previous)
    resumed = harbor(process.env.EVERLIGHT_BASELINE ? original : checked)
    previous.dispose()
    assert.equal(resumed.events.length, 0)
    compare(migrated, resumed.run)
    assert.deepEqual(aim(resumed), aim(live))
  }
  try {
    for (let level = 1; level <= watches.length && !live.terminal(); level++) {
      const plan = orders.filter((o) => o.level === level)
      for (const { command } of plan) {
        if (!command) continue
        at({ level, command })
        assert.ok(live.order(command))
        assert.ok(resumed.order(command))
        reload()
      }
      assert.ok(live.start())
      assert.ok(resumed.start())
      consume()
      for (let step = 0; step < 2200 && live.state.phase === 'sailing'; step++) {
        at({ level, step })
        if (pick(97) === 0) {
          live.pause()
          resumed.pause()
          reload()
          live.pause()
          resumed.pause()
        }
        const order = plan.find((o) => o.step === step)
        if (order) {
          assert.ok(live.ring(order.lane))
          assert.ok(resumed.ring(order.lane))
          reload()
        }
        live.tick()
        resumed.tick()
        consume()
        if (pick(83) === 0) reload()
      }
      assert.notEqual(live.state.phase, 'sailing')
      reload()
    }
    assert.equal(live.state.phase, outcome)
    return { outcome, tick: live.run.tick, kills: live.state.kills, silver: live.light.read('Silver') }
  } finally {
    live.run.dispose()
    resumed.run.dispose()
  }
})
