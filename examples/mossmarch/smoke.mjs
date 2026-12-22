import assert from 'node:assert/strict'
import { offline } from '../../scripts/offline-play.mjs'
import { measure, recordJourney } from '../../scripts/play-metrics.mjs'
import { repeatRestarts, restarts } from '../../scripts/play-restarts.mjs'

const phone = { width: 390, height: 844 }
const s = await offline('Mossmarch', { viewport: phone, hasTouch: true })
const ready = async (page) => page.waitForSelector('#game:not([inert])', { state: 'attached' })
const tap = (id) => s.click('#' + id, true)
const text = (id) => s.page.locator('#' + id).textContent()
const phase = () => s.page.locator('#game').getAttribute('data-phase')
const settle = () =>
  s.page.locator('#paper').evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
  })
const pressed = (lane) => s.page.locator('#' + lane).getAttribute('aria-pressed')
const info = async () =>
  Object.fromEntries(
    await Promise.all(
      ['location', 'time', 'red', 'blue', 'gold', 'count', 'rest', 'incoming', 'eta'].map(async (id) => [
        id,
        (await text(id)).trim(),
      ]),
    ),
  )
async function launch(options) {
  await s.open(options)
  await ready(s.page)
  await s.advance(0)
  assert.equal(await phase(), 'ready')
}
async function drag(role, target, cancel = false) {
  const card = await s.page.locator('#' + role).boundingBox()
  const board = await s.page.locator('#map').boundingBox()
  const start = { x: card.x + card.width * 0.5, y: card.y + card.height * 0.5 }
  const point = {
    x: board.x + board.width * (target === 'right' ? 0.75 : 0.25),
    y: board.y + board.height * 0.7,
  }
  const touch = (type, touchPoints) => s.cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [start])
  await touch('touchMove', [{ x: start.x, y: start.y - 30 }])
  await touch('touchMove', [point])
  await s.advance(0)
  assert.equal(await s.page.locator('#ghost').count(), 1)
  await s.capture(cancel ? 'cancel-drag' : 'aim')
  await touch(cancel ? 'touchCancel' : 'touchEnd', [])
  await s.advance(0)
  assert.equal(await s.page.locator('#ghost').count(), 0)
  s.log({ drag: role, start, point, cancel })
}
async function sizes() {
  await launch()
  assert.equal(await s.page.evaluate(() => window.playback.audio.started), 0)
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [390, 844],
    [430, 932],
    [768, 1024],
    [1280, 800],
  ]) {
    await s.page.setViewportSize({ width, height })
    await s.page.waitForFunction(
      () =>
        Math.abs(
          document.querySelector('#map').width -
            document.querySelector('#map').getBoundingClientRect().width,
        ) < 1,
      null,
      { polling: 20 },
    )
    await s.advance(0)
    await s.layout('ready-' + width)
    const bounds = await s.page.evaluate(() => {
      const { left, right } = document.querySelector('#game').getBoundingClientRect()
      return [...document.querySelectorAll('main button,#wallet,#bar,#troops')].flatMap((el) => {
        const box = el.getBoundingClientRect()
        if (!box.width) return []
        return box.left < left - 1 ||
          box.right > right + 1 ||
          box.bottom > innerHeight + 1 ||
          box.top < 0 ||
          box.width < 40 ||
          (box.height < 37 && el.tagName === 'BUTTON')
          ? [el.id]
          : []
      })
    })
    assert.deepEqual(bounds, [], 'controls outside ' + width)
  }
  await s.page.setViewportSize(phone)
  await tap('help')
  await s.layout('guide')
  await tap('ok')
  await tap('next')
  assert.equal(await text('title'), '버섯 협곡')
  await tap('next')
  assert.equal(await text('title'), '가시 왕관')
  await tap('next')
  assert.equal(await text('title'), '이끼 여울')
  await tap('audio')
  assert.equal(await s.page.locator('#audio').getAttribute('aria-label'), '소리 켜기')
  const silent = await s.page.evaluate(() => window.playback.audio.started)
  await drag('archer', 'left', true)
  assert.equal(await phase(), 'ready')
  await drag('guard', 'right')
  assert.equal(await phase(), 'battle')
  assert.equal(await pressed('right'), 'true')
  assert.equal(await text('gold'), '5')
  await s.advance(100, 10)
  await tap('speed')
  await s.advance(100, 10)
  assert.equal(await text('time'), '1:57')
  const board = await s.page.locator('#map').boundingBox()
  await s.page.touchscreen.tap(board.x + board.width * 0.2, board.y + board.height * 0.68)
  assert.equal(await pressed('left'), 'true')
  await s.press('3')
  await s.advance(100, 10)
  assert.equal(await text('gold'), '4')
  await tap('bear')
  assert.match(await text('notice'), /도토리 1개/)
  await s.layout('shortfall')
  assert.equal(await s.page.evaluate(() => window.playback.audio.started), silent)
  await s.press('p')
  const atPause = await info()
  await s.advance(200, 12)
  assert.deepEqual(await info(), atPause)
  await tap('retry')
  assert.equal(await phase(), 'ready')
  assert.equal(await text('gold'), '7')
  await tap('audio')
}

// All observations in this browser come from the UI. No game modules,
// simulated commands, seed overrides or snapshots are injected into it.
async function opening() {
  await tap('right')
  await tap('guard')
  await s.advance(100, 20)
  await tap('left')
  await tap('bear')
  await s.advance(100, 50)
  await tap('right')
  await tap('archer')
  await s.advance(100, 10)
  assert.equal(await text('time'), '1:52')
  assert.equal(await text('gold'), '2')
}
async function fork() {
  await opening()
  const pivot = await info()
  await s.layout('decision')
  await tap('pause')
  await tap('save')
  assert.match(await text('feedback'), /저장했어요/)
  await s.layout('save')
  await tap('resume')
  await s.advance(250, 185)
  assert.equal(await phase(), 'lost')
  assert.equal(await text('time'), '1:08')
  assert.equal((await info()).red, '219')
  await settle()
  await s.layout('loss')
  await tap('retry')
  assert.equal(await text('gold'), '7')
  await launch()
  await s.layout('reopened')
  await tap('continue')
  assert.deepEqual(await info(), pivot)
  await tap('rally')
  assert.equal(await text('gold'), '1')
  assert.equal(await text('rest'), '18초')
  await s.advance(100)
  await s.layout('signal')
  await s.advance(100, 8)
  await s.layout('reinforced')
  await s.advance(100, 94)
  await s.capture('siege')
  await s.advance(100, 84)
  assert.equal(await phase(), 'won')
  assert.equal(await s.page.locator('#sheet').isVisible(), false)
  await s.capture('final-impact')
  await s.advance(100, 7)
  assert.equal(await text('time'), '1:34')
  assert.equal((await info()).blue, '270')
  assert.match(await text('stats'), /집결 1/)
  await settle()
  await s.layout('victory')
  await tap('advance')
  assert.equal(await text('title'), '버섯 협곡')
  s.log({ pivot, branch: 'hold 0–219 / rally 270–0' })
}
async function campaign() {
  const cycle = ['guard', 'archer', 'mage', 'guard', 'bear']
  for (const chapter of ['버섯 협곡', '가시 왕관']) {
    assert.equal(await text('title'), chapter)
    await s.press('ArrowRight')
    let i = 0
    for (let n = 0; n <= 240; n++) {
      const role = cycle[i % cycle.length]
      if ((await s.page.locator('#' + role).getAttribute('aria-disabled')) !== 'true') {
        await tap(role)
        i++
      }
      await s.advance(250, 2)
      if (n === 28) await s.capture('front-' + chapter)
      if ((await phase()) !== 'battle') break
    }
    assert.equal(await phase(), 'won', chapter)
    await s.advance(250, 3)
    await settle()
    await s.layout('victory-' + chapter)
    await tap('advance')
  }
  assert.equal(await text('title'), '이끼 여울')
}
async function accessibility() {
  await launch({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' })
  await s.press('ArrowRight')
  assert.equal(await pressed('right'), 'true')
  await s.press('1')
  await s.advance(100, 10)
  await s.press('Space')
  assert.equal(await text('rest'), '18초')
  await s.press('p')
  await s.layout('pause-small')
  await s.press('p')
  await s.advance(100, 10)
  assert.equal(await text('time'), '1:58')
  await s.layout('motion-reduced')
  await tap('help')
  await s.capture('small-guide')
  await tap('close')
  assert.equal(await phase(), 'battle')
}
async function cycles() {
  return repeatRestarts(s, {
    start: async () => {
      await ready(s.page)
      await s.advance(0)
    },
    play: async () => {
      await opening()
      await tap('rally')
      await s.advance(250, 80)
      assert.equal(await phase(), 'won')
      return await text('score')
    },
    reset: async () => {
      await tap('retry')
      assert.equal(await phase(), 'ready')
      return s.resources()
    },
  })
}

async function realTime(page, report = async () => {}) {
  const until = async (time) =>
    page.waitForFunction((time) => document.getElementById('time').textContent === time, time, {
      polling: 20,
    })
  await tap('right')
  await tap('guard')
  await until('1:58')
  await tap('left')
  await tap('bear')
  await until('1:53')
  await tap('right')
  await tap('archer')
  await until('1:52')
  await report('choice', await info())
  await tap('rally')
  await report('rally', await info())
  await page.waitForSelector('#record:not([hidden])', { timeout: 62000 })
  await report('end', await info())
  assert.equal(await phase(), 'won')
}
async function measureBattle() {
  for (const name of ['bridges-a', 'bridges-b']) {
    await measure(
      s,
      name,
      async (page) => {
        await tap('right')
        await tap('guard')
        await page.waitForTimeout(970)
        await tap('left')
        await tap('archer')
        await page.waitForTimeout(4320)
        await tap('right')
        await tap('mage')
        await page.waitForTimeout(1230)
        await tap('rally')
        await page.waitForTimeout(3330)
        await s.capture(name)
        assert.equal(await phase(), 'battle')
        assert.notEqual(await text('rest'), '0초')
      },
      { ready },
    )
  }
}
try {
  if (restarts) await cycles()
  else if (process.argv.includes('--journey'))
    await recordJourney(s, 41, ready, ({ page, report }) => realTime(page, report))
  else if (process.argv.includes('--measure')) await measureBattle()
  else {
    await sizes()
    await fork()
    await campaign()
    await accessibility()
    console.log('Touch, drag/cancel, both endings, process restore, all chapters and keyboard passed.')
  }
} finally {
  await s.close()
}
