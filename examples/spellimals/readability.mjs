import assert from 'node:assert/strict'
import { offline } from '../../scripts/offline-play.mjs'
import { autoDraft } from './cards.ts'
import { next, simulate, start } from './journey.ts'
import { session } from './session.ts'

// Use a real run with a late burst. Rehydrate a second before the sample
// so that trails, short-lived impacts and HUD totals have time to accumulate.
let journey = start(1005)
while (journey.round < 31) {
  journey = next(
    journey,
    simulate(journey),
    autoDraft(journey.log.seed, journey.round, 'dawn', journey.party.dawn),
  )
}
const run = session(journey, true)
let save
try {
  while (run.fight.frame < 259) assert.ok(run.tick())
  run.toggle()
  save = run.save()
} finally {
  run.fight.dispose()
}

const play = await offline('Spellimals', { controlled: true, viewport: { width: 1280, height: 800 } })
try {
  await play.open()
  await play.page.addInitScript((data) => localStorage.setItem('spellimals.v1.journey', data), save)
  await play.page.reload()
  await play.page.evaluate(() => document.fonts.ready.then(() => true))
  await play.advance(0)
  await play.page.waitForFunction(() => !document.querySelector('#game').inert, null, { polling: 20 })
  await play.click('#pause')
  await play.advance(250, 4)
  async function sample(name) {
    await play.advance(0)
    const state = await play.page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__)
    assert.equal(state.round, 31)
    assert.equal(state.tick, 319)
    assert.equal(state.missiles, 184)
    assert.equal(state.renderer.cores, state.missiles)
    assert.equal(state.fields, 6)
    assert.ok(state.renderer.boundaries >= state.fields)
    play.log({ name, ...state })
    await play.capture(name)
    return state
  }
  const tactical = await sample('tactical')
  assert.equal(tactical.presentation.trail, 0)
  assert.equal(tactical.presentation.particles, 0)
  async function toggle() {
    await play.click('#observe')
    await play.click('#adaptive')
  }
  await toggle()
  const fixed = await sample('fixed')
  assert.ok(fixed.renderer.ribbons > tactical.renderer.ribbons)
  assert.ok(fixed.renderer.glows > tactical.renderer.glows)
  await toggle()
  for (const mode of ['focus', 'analysis', 'cinematic', 'element']) {
    await play.click('#observe')
    await play.click(mode === 'element' ? '[data-element=ice]' : '[data-mode=' + mode + ']')
    if (mode === 'focus') await play.click('#roster .hero:nth-child(2)')
    const snapshot = await sample(mode)
    assert.equal(snapshot.presentation.mode, mode)
    assert.ok(snapshot.presentation.adaptive)
  }
  assert.deepEqual(play.errors, [])
  console.log({ output: play.output, adaptive: tactical.renderer, fixed: fixed.renderer })
} finally {
  await play.close()
}
