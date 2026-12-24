import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { offline } from '../../scripts/offline-play.mjs'

const real = process.argv.includes('--play')
const phone = { width: 390, height: 844 }
const desktop = { width: 1280, height: 800 }
const s = await offline('Evercast', { viewport: desktop, controlled: !real, hasTouch: true })
const click = (selector, touch = false) => s.click(selector, touch)
const text = (selector) => s.page.locator(selector).innerText()
const phase = () => s.page.locator('#game').getAttribute('data-phase')
const state = () => s.page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__)
const ready = () =>
  s.page.waitForFunction(() => !document.querySelector('#game').inert, null, { polling: 25 })
async function settled() {
  await s.page.evaluate(async () => {
    const animations = document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity)
    await Promise.all(animations.map((a) => a.finished.catch(() => {})))
  })
}
async function open(options) {
  await s.open(options)
  await ready()
  if (!real) await s.advance(17)
  const surfaces = await s.surfaces()
  assert.ok(surfaces.some((surface) => surface.canvas === 'world' && surface.type === 'webgl2'))
}
async function until(expected, limit = 110) {
  for (let i = 0; i < limit; i++) {
    if ((await phase()) === expected) return
    if (real) await s.page.waitForTimeout(100)
    else await s.advance(250)
  }
  assert.fail('Expected ' + expected + ' but saw ' + (await phase()))
}
async function resize(width, height) {
  await s.page.setViewportSize({ width, height })
  if (!real) await s.advance(20)
  await s.page.waitForFunction(
    () =>
      document.getElementById('world').width ===
      Math.floor(innerWidth * window.__THREE_GAME_DIAGNOSTICS__.renderer.dpr),
    null,
    { polling: 25 },
  )
}
async function sizes() {
  await open()
  assert.equal(await phase(), 'ready')
  assert.equal(await s.page.evaluate(() => window.playback.audio.started), 0)
  for (const [w, h] of [
    [320, 568],
    [375, 667],
    [390, 844],
    [430, 932],
    [667, 375],
    [844, 390],
    [768, 1024],
    [1024, 768],
    [1280, 800],
    [1920, 900],
  ]) {
    await resize(w, h)
    await s.layout('ready-' + w + 'x' + h, 'header button,footer button,#bars button')
    assert.equal(await s.page.locator('.life:visible').count(), 6)
  }
  await resize(desktop.width, desktop.height)
}
async function camera() {
  const locations = () => s.page.locator('.life').evaluateAll((bars) => bars.map((b) => b.style.transform))
  const initial = await locations()
  await s.page.mouse.move(624, 420)
  await s.page.mouse.down()
  await s.page.mouse.move(736, 365, { steps: 6 })
  await s.page.mouse.up()
  await s.page.mouse.wheel(0, -124)
  await s.advance(17)
  assert.notDeepEqual(await locations(), initial)
  await s.capture('orbit')
  await click('#camera')
  await s.advance(17)
  assert.deepEqual(await locations(), initial)
  await click('#roster button:first-child')
  await settled()
  await click('[data-focus]')
  await s.advance(125, 8)
  assert.notDeepEqual(await locations(), initial)
  assert.equal(await s.page.locator('.life.tracked:visible').count(), 1)
  assert.equal((await state()).tick, 0)
  await s.capture('close-up')
  await click('#camera')
  await s.advance(125, 8)
  assert.deepEqual(await locations(), initial)
  assert.equal(await s.page.locator('.life.tracked').count(), 0)
}
async function presentation() {
  const before = await state()
  const lens = async () => {
    await click('#observe')
    await settled()
  }
  await s.press('v')
  await settled()
  await s.layout('watch-modes')
  await click('[data-mode="focus"]')
  await click('#roster .hero:nth-child(2)')
  await s.advance(17)
  const focus = await state()
  assert.equal(focus.presentation.mode, 'focus')
  assert.equal(await s.page.locator('.life.observed').count(), 1)
  assert.equal(
    String(focus.presentation.actor),
    await s.page.locator('#roster .hero:nth-child(2)').getAttribute('data-unit'),
  )
  await resize(phone.width, phone.height)
  await lens()
  await s.layout('phone-modes')
  await click('[data-element="bolt"]', true)
  await s.advance(17)
  assert.equal((await state()).presentation.element, 'bolt')
  await resize(desktop.width, desktop.height)
  for (const adaptive of [false, true]) {
    await lens()
    await click('#adaptive')
    await s.advance(17)
    assert.equal((await state()).presentation.adaptive, adaptive)
  }
  for (const mode of ['analysis', 'cinematic', 'tactical']) {
    await lens()
    await click('[data-mode="' + mode + '"]')
    await s.advance(17)
    const after = await state()
    assert.equal(after.presentation.mode, mode)
    assert.equal(after.tick, before.tick)
    assert.equal(after.renderer.cores, before.missiles)
    assert.ok(after.renderer.boundaries >= after.fields)
  }
}
async function checkpoint() {
  await s.press('Space')
  assert.equal(await phase(), 'battle')
  await s.advance(100, 17)
  const first = await state()
  assert.ok(first.tick > 50 && first.missiles > 0)
  await s.capture('opening-volley')
  await click('#pause')
  await s.advance(200, 3)
  assert.equal((await state()).tick, first.tick)
  const paused = (await state()).renderer.frame
  await s.advance(200, 2)
  assert.equal((await state()).renderer.frame, paused)
  await presentation()
  await click('#records')
  await settled()
  await s.layout('contributions')
  assert.match(await text('.loadout'), /스킬.*|패시브/)
  assert.match(await text('.wardText'), /실드/)
  await click('#panel [data-side=dusk]')
  assert.ok((await s.page.locator('#panel [data-side=dusk]').getAttribute('aria-pressed')) === 'true')
  await click('#panel [data-action=close]')
  await open()
  assert.equal(await phase(), 'paused')
  const restored = await state()
  assert.equal(restored.tick, first.tick)
  assert.equal(restored.missiles, first.missiles)
  await click('#pause')
  await s.advance(200, 34)
  await s.capture('ritual')
  await click('[data-rate="4"]')
  await until('draft')
}
async function reward() {
  const titles = await s.page.locator('.card strong').allInnerTexts()
  assert.deepEqual(titles, ['새로운 마법사', '삼중 분열', '대마법'])
  await settled()
  await s.layout('reward', '#rewards button')
  await click('[data-card=pact-grand]')
  assert.match(await text('[data-target="0"]'), /계약.*대마법/)
  await click('[data-card=recruit]')
  assert.ok(await s.page.locator('#apply').isEnabled())
  await s.press('2')
  assert.ok(await s.page.locator('#apply').isDisabled())
  assert.equal(await s.page.locator('[data-target]').count(), 3)
  await open({ viewport: phone, reducedMotion: 'reduce' })
  assert.equal(await phase(), 'draft')
  await s.layout('phone-targets', '#rewards button')
  await click('.rewardTop [data-action=stats]', true)
  const firstId = await s.page.locator('#roster .hero').first().getAttribute('data-unit')
  await click('.leaders [data-inspect="' + firstId + '"]', true)
  assert.match(await text('.preview'), /삼중 분열/)
  assert.equal(await s.page.locator('.glyph.eligible').count(), 1)
  await s.capture('phone-compatible')
  await click('#panel [data-target="0"]', true)
  assert.equal(await s.page.locator('dialog[open]').count(), 0)
  assert.equal(await text('#picked'), '1 / 1')
  await click('[data-action=review]', true)
  await click('[data-rate="4"]', true)
  await until('draft')
  assert.equal(await text('#picked'), '1 / 1')
  await click('#apply', true)
  assert.equal(await text('#round'), '02')
  await s.advance(100, 3)
  await s.capture('phone-second-round')
  await click('#roster button:first-child', true)
  assert.match(await text('.tree'), /삼중 분열/)
  assert.equal(await s.page.locator('.glyph').count(), 2)
  await s.capture('phone-tree')
  await click('#panel [data-action=close]', true)
  await until('draft')
  await click('[data-card=recruit]', true)
  await click('#apply', true)
  assert.equal(await s.page.locator('#roster .hero').count(), 4)
  await until('draft')
  await click('[data-card=pick]', true)
  await click('#apply', true)
  await until('draft')
  assert.equal(await text('#picked'), '0 / 2')
  for (const i of [0, 1]) {
    const selector = '.deck .card:nth-child(' + (i + 1) + ')'
    await click(selector, true)
    const target = s.page.locator('.candidate[data-target]:enabled').first()
    if (await target.count()) {
      const id = await target.getAttribute('data-target')
      await click('[data-target="' + id + '"]', true)
    }
  }
  assert.equal(await text('#picked'), '2 / 2')
  await click('#apply', true)
  await s.advance(250)
  assert.equal(await text('#round'), '05')
  assert.equal(await s.page.locator('.life.elite').count(), 1)
  await s.capture('guardian')
  await click('.life.elite', true)
  await s.page.locator('[data-focus]').scrollIntoViewIfNeeded()
  await click('[data-focus]', true)
  await s.advance(30)
  assert.equal(await s.page.locator('.life.tracked.elite:visible').count(), 1)
  await s.capture('guardian-camera')
  await click('#camera', true)
  await resize(desktop.width, desktop.height)
  await click('#pause')
}
async function files() {
  await click('#settings')
  await settled()
  await s.layout('settings')
  const downloading = s.page.waitForEvent('download')
  await click('[data-action=export]')
  const downloaded = await downloading
  const path = join(s.output, downloaded.suggestedFilename())
  await downloaded.saveAs(path)
  const log = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(log.seed, 47341)
  assert.equal(log.turns.length, 4)
  assert.equal(log.turns[0].choice.picks[0].target, 0)
  const input = s.page.locator('#file')
  await input.setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  })
  await s.page.waitForFunction(() => document.getElementById('warning').textContent.length > 0, null, {
    polling: 25,
  })
  await input.setInputFiles(path)
  await s.page.waitForFunction(() => !document.querySelector('#panel').open, null, { polling: 25 })
  assert.equal(await text('#round'), '01')
  await s.advance(16)
  assert.ok((await state()).replay)
  await until('paused', 200)
  assert.match(await text('#toast'), /결과가 일치/)
  assert.equal(await text('#round'), '05')
  const paused = await state()
  await click('#records')
  await click('[data-page="0"]')
  await settled()
  await s.layout('history')
  assert.equal(await s.page.locator('.chapter').count(), 4)
  await click('[data-review="2"]')
  assert.equal(await text('#round'), '02')
  await until('paused')
  assert.match(await text('#toast'), /2라운드의 결과가 일치/)
  assert.equal((await state()).tick, paused.tick)
  assert.equal((await state()).round, paused.round)
  await click('#settings')
  const altered = structuredClone(log)
  altered.turns[0].damage[0]++
  await s.page.locator('#file').setInputFiles({
    name: 'altered.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(altered)),
  })
  await s.page.waitForFunction(() => !document.querySelector('#panel').open, null, { polling: 25 })
  await until('paused')
  assert.match(await text('#toast'), /1라운드의 기록이 일치하지/)
  assert.equal((await state()).tick, paused.tick)
  assert.equal((await state()).round, paused.round)
  await click('#settings')
  await click('[data-action=watch]')
  await s.press('Escape')
  assert.equal(await phase(), 'paused')
  await click('#settings')
  await click('#bloom')
  await s.page.locator('#newSeed').fill('0')
  await click('#newGame [type=submit]')
  await click('#confirm')
  await s.advance(20)
  assert.equal(await text('#seed'), '0')
  assert.equal(await phase(), 'ready')
  assert.equal((await state()).renderer.postPasses, 0)
  await click('#auto')
  await click('#start')
  await click('[data-rate="4"]')
  for (let i = 0; i < 70 && (await text('#round')) === '01'; i++) await s.advance(250)
  assert.equal(await text('#round'), '02')
  await click('#auto')
  await until('draft')
  assert.deepEqual(s.errors, [])
}
async function play() {
  await open()
  await s.page.evaluate(() => {
    let last = 0
    const series = (window.intervals = [])
    function frame(t) {
      if (last && window.__THREE_GAME_DIAGNOSTICS__.phase === 'battle') series.push(t - last)
      last = t
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await click('#start')
  await s.page.waitForTimeout(1120)
  assert.equal(await phase(), 'battle')
  await s.capture('desktop-battle')
  await click('#records')
  const at = (await state()).tick
  await s.page.waitForTimeout(320)
  assert.equal((await state()).tick, at)
  await s.press('Escape')
  await click('[data-rate="2"]')
  await until('draft', 225)
  await settled()
  await s.capture('cards')
  await click('[data-card=split]')
  await click('[data-target="1"]')
  await click('#apply')
  await resize(phone.width, phone.height)
  await click('[data-rate="1"]', true)
  await s.page.waitForTimeout(1010)
  await s.capture('phone-battle')
  await click('#pause', true)
  assert.equal(await phase(), 'paused')
  await click('#audio', true)
  const data = await s.page.evaluate(() => {
    const sorted = window.intervals.sort((a, b) => a - b)
    return {
      frames: sorted.length,
      p50: sorted[Math.floor(sorted.length * 0.5)],
      p95: sorted[Math.floor(sorted.length * 0.95)],
      audio: window.playback.audio,
      diagnostics: window.__THREE_GAME_DIAGNOSTICS__,
    }
  })
  assert.ok(data.audio.started > 1 && data.frames > 30)
  await writeFile(join(s.output, 'frames.json'), JSON.stringify(data, null, 2))
  console.log(data)
  await s.resources()
}
try {
  console.log('Writing evidence to', s.output)
  if (real) await play()
  else {
    await sizes()
    await camera()
    await checkpoint()
    await reward()
    await files()
  }
  console.log('Offline checks passed')
} finally {
  await s.close()
}
