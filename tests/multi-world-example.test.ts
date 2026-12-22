import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compileWorlds, evaluateWorlds, manageWorlds, type WorldOutput } from '../src/engine/worlds'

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
