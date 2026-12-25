import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import {
  compileWorlds,
  evaluateWorlds,
  manageWorlds,
  type WorldOutput,
} from '../packages/engine/src/worlds'

const project = compileWorlds(
  parse(readFileSync(new URL('../examples/multi-world-runtime/project.yaml', import.meta.url), 'utf8')),
)
function open() {
  const live = project.create()
  const [game, preview, ui] = project.ir.definitions.map((def, i) =>
    live.instantiate(def.id, ['game', 'preview', 'ui'][i], 71),
  )
  const messages: WorldOutput[] = []
  for (const handle of [game, preview, ui]) live.subscribe(handle, (row) => messages.push(row))
  for (const route of project.ir.routes) {
    const select = (definition: string) =>
      live.list().find((h) => live.inspect(h).definition === definition)!
    live.connect(route.id, select(route.from), select(route.to))
  }
  for (const handle of live.list()) live.start(handle)
  for (let frame = 0; frame < 120; frame++) live.advance(1 / 60)
  live.pause(game)
  return { live, game, preview, ui, messages }
}
test('equipment: changing and cancelling the helmet leaves combat time, RNG and timers unchanged', () => {
  const { live, game, preview, ui } = open()
  const before = live.snapshot(game)
  assert.ok(before.simulation.streams.length)
  live.post(ui, 'choose', 3)
  live.advance(0.05)
  live.advance(0.1)
  assert.equal(live.inspect(preview).values['Knight.helm'], 3)
  live.post(ui, 'cancel')
  live.advance(0.05)
  live.advance(1)
  assert.equal(live.inspect(preview).values['Knight.helm'], 1)
  assert.ok(live.inspect(preview).time > 3)
  assert.deepEqual(live.snapshot(game), before)
  live.close()
})
for (const scenario of ['accept', 'sell', 'close'] as const)
  test('equipment: queued request is decided once on resume / ' + scenario, () => {
    const { live, game, preview, ui, messages } = open()
    live.post(ui, 'choose', 2)
    live.advance(0.05)
    live.advance(0.05)
    live.post(preview, 'confirm')
    live.post(preview, 'confirm')
    live.advance(0.05)
    assert.equal(live.inspect(game).pending, 1)
    if (scenario === 'sell') live.post(game, 'sell', 2)
    if (scenario === 'close') live.dispose(preview)
    live.advance(0.5)
    live.resume(game)
    live.advance(1 / 60)
    assert.equal(live.inspect(game).steps, 121)
    live.advance(0.1)
    const accepted = scenario !== 'sell'
    const actual = live.inspect(game).values
    assert.equal(actual['Knight.equipped'], Number(accepted))
    assert.equal(actual['Knight.rejected'], Number(!accepted))
    assert.equal(actual['Knight.helm'], accepted ? 2 : 1)
    if (scenario !== 'close')
      assert.equal(live.inspect(preview).values['Knight.helm'], actual['Knight.helm'])
    assert.deepEqual(
      messages
        .filter((row) => row.world === game && ['equipped', 'denied'].includes(row.output.name))
        .map((row) => row.output.name),
      [accepted ? 'equipped' : 'denied'],
    )
    live.close()
  })
test('equipment: forecast attack and defense, resume from the same turn, then release everything', async () => {
  const { live, game } = open()
  const manager = manageWorlds(live)
  const saved = live.snapshot(game)
  const { results } = await evaluateWorlds(
    project,
    saved,
    ['attack', 'defend'].map((id) => ({ id, replay: { steps: 60, inputs: [{ step: 0, event: id }] } })),
  )
  const [attack, defense] = results.map((row) => row.inspection.values)
  assert.ok(attack['Knight.foe'] < defense['Knight.foe'])
  assert.ok(attack['Knight.hp'] < defense['Knight.hp'])
  assert.deepEqual(live.snapshot(game), saved)
  assert.ok(manager.dispatch({ op: 'restore', id: game.id, replace: game, source: saved }).ok)
  live.close()
  assert.equal(live.stats().worlds, 0)
  assert.equal(live.stats().subscriptions, 0)
})

test('equipment: losing another item cannot restore ownership of an earlier sale', () => {
  const { live, game, messages } = open()
  try {
    for (const helm of [2, 3, 3]) {
      live.post(game, 'equip', { helm }, live.entity(game, 'Knight'))
      live.post(game, 'sell', helm)
      live.step(game, 1)
    }
    live.post(game, 'equip', { helm: 2 }, live.entity(game, 'Knight'))
    live.step(game, 1)
    const state = live.inspect(game).values
    assert.equal(state['Knight.helm'], 1)
    assert.equal(state['Knight.equipped'], 0)
    assert.equal(state['Knight.rejected'], 4)
    assert.deepEqual(
      messages.filter((m) => m.output.name === 'sold').map((m) => m.output.value),
      [2, 3],
    )
  } finally {
    live.close()
  }
})

test('equipment: bad IDs from a host cannot change the current selection, equipment or waiting state', () => {
  const { live, game, preview, ui } = open()
  try {
    for (const event of ['sync', 'choose']) live.post(ui, event, 0)
    live.post(preview, 'tryOn', 1.5)
    live.post(preview, 'sync', 4)
    live.post(game, 'sell', -1)
    live.step(game)
    live.advance(0.2)
    assert.equal(live.inspect(preview).values['Knight.helm'], 1)
    assert.equal(live.inspect(ui).values['Rack.helm'], 1)
    assert.equal(live.inspect(game).values['Knight.helm'], 1)
    assert.equal(live.diagnostics().filter((d) => d.code === 'helmet.unknown').length, 5)
    assert.equal(live.inspect(game).status, 'paused')
  } finally {
    live.close()
  }
})

test('equipment: worn gear cannot be sold and restoring a checkpoint restores its inventory', () => {
  const { live, game } = open()
  try {
    const initial = live.snapshot(game)
    live.post(game, 'sell', 1)
    live.post(game, 'sell', 2)
    live.step(game)
    const sold = live.snapshot(game)
    assert.equal(live.inspect(game).values['Knight.ownsPlume'], 1)
    assert.equal(live.inspect(game).values['Knight.ownsWings'], 0)
    assert.equal(live.diagnostics().at(-1)?.code, 'helmet.inUse')
    const request = {
      steps: 1,
      inputs: [{ step: 0, event: 'equip', target: 'Knight', value: { helm: 2 } }],
    }
    assert.equal(live.replay(sold, request).requests[0].output.name, 'denied')
    const replacement = live.restore(initial, 'game', game)
    assert.equal(live.replay(live.snapshot(replacement), request).requests[0].output.name, 'equipped')
    assert.deepEqual(live.snapshot(replacement), initial)
  } finally {
    live.close()
  }
})
