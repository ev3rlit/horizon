import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Screen } from '../packages/engine/src/ui'
import { gameRoot } from '../packages/game-ui/src/react'
import { ImpactHud, impactMessage } from '../works/impact-hud'
import { behavior, compileBehavior, onRejection, perform } from '../packages/engine/src/ai'
import { impact, health, shield, heat, recoil } from '../works/impact'
import { evaluate } from '../packages/engine/src/time'
import { compileDomain } from '../packages/engine/src/domains'
import { parseWorld } from '../packages/engine/src/world'
import { compileGame, ref, type EngineIssue, type Output } from '../packages/engine/src/composition'

test('One memory screen drives committed contacts and cannot present a rejected or rolled back hit', () => {
  const world = impact.attach(parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8')))
  const outputs: Output[] = [],
    errors: EngineIssue[] = []
  const run = compileGame(world.simulation!.game).create({
    seed: world.seed,
    onEmit: (output) => outputs.push(output),
  })
  const link = impact.connect(run)
  const ui = new Screen({
    game: impact.game,
    command(id) {
      const result = link.act(id)
      if (!result.ok) errors.push(result.error)
      present()
    },
  })
  const root = gameRoot(ui)
  const present = () => ui.present(evaluate(world, 0), run)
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
  const world = impact.attach(parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8')))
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
    game: impact.game,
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
    screen.present(evaluate(world, 0), player.run)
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

test('Only a settled hit restarts the game-time reticle. Every view and replay retains the same physical hit and health', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  const events: Output[] = []
  const { run, act } = impact.create({ onEmit: (o) => events.push(o) })
  const ui = new Screen({ game: impact.game })
  const root = gameRoot(ui)
  root.render(<ImpactHud shielded={false} message="표적 준비" />)
  const show = (tick: number, degree: number, hp: number, temperature: number) => {
    run.advanceToTick(tick)
    const before = run.snapshot()
    const frame = evaluate(world, tick / 1e6)
    for (let redraw = 0; redraw < 3; redraw++) ui.present(frame, run)
    assert.equal(ui.item('health')!.ratio, hp / 100)
    assert.equal(run.read(heat), temperature)
    assert.ok(Math.abs(ui.item('reticle')!.radians! - (degree * Math.PI) / 180) < 1e-10)
    assert.deepEqual(run.snapshot(), before)
  }
  show(0, 0, 100, 0)
  const shielded = act('fire')
  assert.ok(!shielded.ok && shielded.error.code === 'target.shielded')
  show(80000, 0, 100, 0)
  assert.equal(run.read(recoil.position), 0)
  assert.ok(act('shield').ok)
  const hit = act('fire')
  assert.ok(hit.ok && hit.value.contact?.entity === 'Beacon')
  assert.ok(Math.abs(hit.value.contact.fraction - 6.8 / 12) < 1e-12)
  assert.deepEqual(
    hit.value.presentation.map((p) => p.route.kind),
    ['tone', 'flash'],
  )
  show(120000, 21, 75, 1)
  show(160000, 42, 75, 1)
  show(240000, -15, 75, 1)
  assert.ok(act('fire').ok)
  show(240000, 0, 50, 2)
  show(320000, 42, 50, 2)
  const failed = act('fire')
  assert.ok(!failed.ok && failed.error.code === 'emitter.fault')
  assert.equal(failed.error.context.committed, false)
  assert.equal(run.read(recoil.position), 80000)
  show(400000, -15, 50, 2)
  show(490000, 0, 50, 2)
  assert.deepEqual(
    events.map((o) => [o.time, o.name, o.value]),
    [
      [0.08, 'contact', 75],
      [0.24, 'contact', 50],
    ],
  )
  assert.equal(root.commits, 1)
  root.dispose()
  run.dispose()
})

test('Removing the optional clock, flash and exposure or replacing the cue does not alter the collision, health or refusal history', () => {
  const raw = JSON.parse(JSON.stringify(impact.ir)) as typeof impact.ir
  raw.game.entities = raw.game.entities.filter((e) => e.id !== recoil.entity.id)
  raw.routes = raw.routes.filter((route) => route.kind === 'tone')
  raw.bindings = []
  const audioOnly = compileDomain(raw)
  const replaced = compileDomain({
    ...raw,
    routes: raw.routes.map((route) => ({ ...route, frequency: 330 })),
  })
  const silent = compileDomain({ ...raw, routes: [] })
  const tracks = [impact, audioOnly, replaced, silent].map((declaration) => {
    const outputs: Output[] = []
    const { run, act } = declaration.create({ onEmit: (o) => outputs.push(o) })
    const actions = ['fire', 'shield', 'fire', 'fire', 'fire', 'cool', 'fire', 'fire', 'fire']
    const decisions = actions.map((input, i) => {
      run.advanceToTick([0, 1, 33333, 77123, 160000, 340000, 340000, 440000, 535000][i])
      const outcome = act(input)
      return {
        at: run.tick,
        hp: run.read(health),
        heat: run.read(heat),
        shield: run.read(shield),
        result: outcome.ok
          ? { contact: outcome.value.contact, outputs: outcome.value.outputs }
          : outcome.error,
      }
    })
    const cues = declaration
      .present(outputs)
      .filter((x) => x.route.kind === 'tone')
      .map((x) => x.route)
    run.dispose()
    return { decisions, outputs, cues }
  })
  const [full, audio, retuned, mute] = tracks
  assert.deepEqual(
    full.decisions.map((d) => d.hp),
    [100, 100, 75, 50, 50, 50, 25, 0, 0],
  )
  for (const other of tracks.slice(1)) {
    assert.deepEqual(other.decisions, full.decisions)
    assert.deepEqual(other.outputs, full.outputs)
  }
  assert.equal(full.cues.length, 4)
  assert.deepEqual(audio.cues, full.cues)
  assert.deepEqual(
    retuned.cues,
    full.cues.map((cue) => ({ ...cue, frequency: 330 })),
  )
  assert.deepEqual(mute.cues, [])
})
