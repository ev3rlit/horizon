import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Screen } from '../src/engine/ui'
import { gameRoot } from '../src/game-ui/react'
import { ImpactHud, impactMessage } from '../src/game-ui/impact-hud'
import { behavior, compileBehavior, onRejection, perform } from '../src/engine/ai'
import { impact, health, shield, heat } from '../src/plugins/impact'
import { evaluate } from '../src/engine/time'
import { parseWorld } from '../src/engine/world'
import { compileGame, ref, type EngineIssue, type Output } from '../src/engine/composition'

test('One memory screen drives committed contacts and cannot present a rejected or rolled back hit', () => {
  const world = impact.attach(parseWorld(readFileSync('worlds/01-boreal.json', 'utf8')))
  const outputs: Output[] = [],
    errors: EngineIssue[] = []
  const run = compileGame(world.simulation!.game).create({
    seed: world.seed,
    onEmit: (output) => outputs.push(output),
  })
  const link = impact.connect(run)
  const ui = new Screen({
    command(id) {
      const result = link.act(id)
      if (!result.ok) errors.push(result.error)
      present()
    },
  })
  const root = gameRoot(ui)
  const present = () =>
    ui.present(evaluate(world, 0), {
      'Beacon.health': run.read(health),
      'Beacon.shield': run.read(shield),
      'Beacon.heat': run.read(heat),
    })
  root.render(<ImpactHud message="표적 준비" shielded={false} />)
  present()
  for (const [button, hp, fault] of [
    ['fire', 100, 'target.shielded'],
    ['shield', 100, ''],
    ['fire', 75, ''],
    ['fire', 50, ''],
    ['fire', 50, 'emitter.fault'],
    ['cool', 50, ''],
    ['fire', 25, ''],
    ['fire', 0, ''],
    ['fire', 0, 'target.depleted'],
  ] as const) {
    const before = errors.length
    assert.ok(ui.press(button))
    assert.equal(errors.length > before ? errors.at(-1)?.code : '', fault)
    assert.equal(run.read(health), hp)
    assert.equal(ui.item('health')?.ratio, hp / 100)
    assert.equal(ui.item('points')?.text, String(hp))
    assert.equal(outputs.filter((o) => o.name === 'contact').length, (100 - hp) / 25)
    assert.equal(run.read(ref('Beacon', 'shade')), (hp - 100) * 0.002)
  }
  assert.deepEqual(
    errors.map((x) => x.kind),
    ['rejection', 'failure', 'rejection'],
  )
  assert.deepEqual(
    outputs.filter((o) => o.name === 'contact').map((o) => o.value),
    [75, 50, 25, 0],
  )
  assert.equal(impact.present(outputs).length, 8)
  root.dispose()
  assert.equal(ui.press('fire'), false)
  run.dispose()
})

test('HUD explains the same clean rejection that makes an agent choose a different action', () => {
  const world = impact.attach(parseWorld(readFileSync('worlds/01-boreal.json', 'utf8')))
  const visual: Output[] = [],
    automatic: Output[] = []
  const player = impact.create({ onEmit: (o) => visual.push(o) })
  const agent = impact.create({ onEmit: (o) => automatic.push(o) })
  const bot = compileBehavior(
    behavior('Beacon', onRejection(perform('fire'), 'target.shielded', perform('shield'))),
    impact,
  ).connect(agent.run)
  let blocked: EngineIssue | undefined
  const screen = new Screen({
    command(id) {
      const outcome = player.act(id)
      if (!outcome.ok) blocked = outcome.error
      draw(!outcome.ok ? impactMessage(outcome.error.code) : undefined)
    },
  })
  const root = gameRoot(screen)
  function draw(text?: string) {
    root.render(
      <ImpactHud message={text ?? '준비'} shielded={!!player.run.read(shield)} warning={!!text} />,
    )
    screen.present(evaluate(world, 0), {
      'Beacon.health': player.run.read(health),
      'Beacon.heat': player.run.read(heat),
    })
  }
  draw()
  assert.ok(screen.press('fire'))
  assert.equal(screen.item('feedback')?.text, '방어막이 막았습니다')
  assert.ok(blocked)
  assert.equal(blocked.context.committed, false)
  assert.equal(player.run.read(shield), 1)
  const alternative = bot.step()
  assert.ok(alternative.ok)
  assert.deepEqual(alternative.value.attempts[0].error, blocked)
  assert.equal(alternative.value.receipt.command, 'shield')
  assert.deepEqual(visual, [])
  assert.deepEqual(automatic, [])
  assert.ok(screen.press('shield'))
  assert.ok(screen.press('fire'))
  assert.ok(bot.step().ok)
  assert.equal(screen.item('health')?.ratio, 0.75)
  assert.deepEqual(automatic, visual)
  assert.deepEqual(player.run.snapshot(), agent.run.snapshot())
  root.dispose()
  player.run.dispose()
  agent.run.dispose()
})
