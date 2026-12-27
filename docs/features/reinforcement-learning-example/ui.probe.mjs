// Run with node --import tsx. Add --browser for a fresh offline build and real clicks.
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replay, start } from '../../../examples/spellimals/journey.ts'
import { restore, session } from '../../../examples/spellimals/session.ts'

const seed = 47341
const game = session(start(seed), true)
try {
  while (game.tick()) {}
  game.draft()
  assert.equal(game.fight.frame, 1662)
  const before = game.save()
  const suggestion = game.auto()
  assert.deepEqual(suggestion.picks, [{ card: 'split', target: 0 }])
  assert.equal(game.save(), before)

  // A delayed target on its own has no binding to the card it was meant for.
  assert.ok(game.choose('split'))
  assert.ok(game.choose('pact-grand'))
  assert.ok(game.target(suggestion.picks[0].target))
  assert.deepEqual(game.picks, [{ card: 'pact-grand', target: 0 }])
  assert.ok(game.choose('recruit'))
  const manual = game.save()
  const alternative = game.advance(suggestion)
  const chosen = game.advance()
  assert.equal(game.save(), manual)
  assert.equal(alternative.log.turns[0].choice.picks[0].card, 'split')
  assert.equal(chosen.log.turns[0].choice.picks[0].card, 'recruit')
  assert.equal(game.journey.log.turns.length, 0)

  // Restoring a checkpoint reconstructs the roster without replaying the verdicts.
  const edited = JSON.parse(manual)
  edited.log = structuredClone(chosen.log)
  edited.log.turns[0].damage[0]++
  edited.frame = 0
  edited.picks = []
  const restored = restore(JSON.stringify(edited))
  try {
    assert.equal(restored.journey.log.turns[0].damage[0], 339)
    assert.throws(() => replay(edited.log), /Replay diverged at round 1/)
  } finally {
    restored.fight.dispose()
  }
  console.log(
    '47341 · auto preserved checkpoint, delayed target accepted on pact-grand, restore ≠ replay',
  )
} finally {
  game.fight.dispose()
}

if (process.argv.includes('--browser')) {
  const { buildStandalone } = await import('../../../scripts/standalone-game.mjs')
  const { offline } = await import('../../../scripts/offline-play.mjs')
  const source = fileURLToPath(new URL('../../../examples/spellimals', import.meta.url))
  const { standalone: title, localNotices } = JSON.parse(
    await readFile(join(source, 'package.json'), 'utf8'),
  )
  const output = await mkdtemp(join(tmpdir(), 'spellimals-01-'))
  process.env.GAME_OUT = join(output, 'web')
  process.env.GAME_HTML = join(output, 'web', title + '.html')
  process.env.GAME_OUTPUT = join(output, 'browser')
  await buildStandalone({ game: source, title, localNotices })
  const ui = await offline(title, { controlled: true, reducedMotion: 'reduce' })
  const saved = () => ui.page.evaluate(() => JSON.parse(localStorage.getItem('spellimals.v1.journey')))
  const phase = () => ui.page.locator('#game').getAttribute('data-phase')
  const ready = () =>
    ui.page.waitForFunction(() => !document.querySelector('#game').inert, null, { polling: 25 })
  try {
    await ui.open()
    await ready()
    assert.equal(await phase(), 'ready')
    assert.ok((await ui.surfaces()).some((s) => s.canvas === 'world' && s.type === 'webgl2'))
    await ui.click('#start')
    await ui.click('[data-rate="4"]')
    for (let i = 0; i < 55 && (await phase()) !== 'draft'; i++) await ui.advance(250)
    assert.equal(await phase(), 'draft')
    assert.equal((await saved()).frame, 1662)
    await ui.click('[data-card=split]')
    const pending = await saved()
    assert.deepEqual(pending.picks, [{ card: 'split' }])
    assert.ok(await ui.page.locator('#apply').isDisabled())
    await ui.page.reload()
    await ready()
    assert.deepEqual(await saved(), pending)
    assert.equal(await ui.page.locator('[data-target]:enabled').count(), 3)
    await ui.click('[data-target="0"]')
    const draft = await saved()
    assert.deepEqual(draft.picks, [{ card: 'split', target: 0 }])
    assert.equal(draft.log.turns.length, 0)
    await ui.click('[data-action=review]')
    await ui.advance(100, 2)
    assert.equal(await phase(), 'battle')
    await ui.press('Escape')
    assert.equal(await phase(), 'draft')
    assert.deepEqual(await saved(), draft)
    await ui.click('[data-card=split]')
    assert.deepEqual((await saved()).picks, [])
    await ui.click('[data-card=recruit]')
    const box = await ui.page.locator('#apply').boundingBox()
    await ui.page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    assert.equal(await phase(), 'battle')
    const applied = await saved()
    assert.equal(applied.log.turns.length, 1)
    assert.deepEqual(applied.log.turns[0].choice.picks, [{ card: 'recruit' }])
    assert.equal(applied.frame, 0)
    console.log(
      ui.page.context().browser()?.version(),
      'WebGL 2 · pending restored, review preserved, one manual commit',
      output,
    )
  } finally {
    await ui.close()
  }
}
