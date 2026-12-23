import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { fixture } from './scenarios.ts'
import { create, save, slot } from './model.ts'
const url =
  process.env.DEMO_URL ||
  pathToFileURL(resolve(process.env.GAME_HTML || '../../artifacts/uidemo/UIDemo.html')).href
const out = resolve(process.env.GAME_OUTPUT || '../../artifacts/uidemo/runs')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const errors = [],
  seen = new Set(),
  results = {}
async function session(width, height, mode = 'click', fixtureId) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: mode === 'touch',
    offline: !process.env.DEMO_URL,
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.captures = new Set()
    window.addEventListener('gotpointercapture', (e) => window.captures.add(e.pointerId), true)
    window.addEventListener('lostpointercapture', (e) => window.captures.delete(e.pointerId), true)
    window.tones = 0
    const begin = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (...args) {
      window.tones++
      return begin.apply(this, args)
    }
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (err) => {
    console.error(err)
    errors.push(String(err))
  })
  page.on('request', (req) => {
    if (!process.env.DEMO_URL && /^https?:/.test(req.url())) errors.push(req.url())
  })
  await page.goto(url)
  await page.waitForSelector('main')
  if (fixtureId) {
    const st = create(fixture(fixtureId), 2)
    await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [slot, save(st)])
    await page.reload()
  }

  if (mode === 'pad')
    await page.evaluate(() => {
      window.keys = Array.from({ length: 16 }, () => ({ pressed: false }))
      Object.defineProperty(navigator, 'getGamepads', { value: () => [{ buttons: window.keys }] })
    })
  const press = async (code) => {
    if (mode !== 'pad') return page.keyboard.press(code)
    await page.evaluate(
      async (i) => {
        const frame = () => new Promise(requestAnimationFrame)
        window.keys[i].pressed = true
        await frame()
        await frame()
        window.keys[i].pressed = false
        await frame()
        await frame()
      },
      code === 'Tab' ? 13 : 0,
    )
  }
  const wait = (id) =>
    page
      .locator('[data-screen="' + id + '"],[data-ui="' + id + '"]')
      .first()
      .waitFor({ timeout: 24000 })
  async function log() {
    for (const name of await page.evaluate(() => [
      document.querySelector('main').dataset.screen,
      ...Array.from(document.querySelectorAll('[data-ui]'))
        .filter((el) => el.getClientRects().length)
        .map((el) => el.dataset.ui),
    ]))
      seen.add(name)
  }
  async function click(id) {
    await page.locator('[data-ui="U14"],[data-ui="U11"]').waitFor({ state: 'detached' })
    const locator = page.locator('#' + id)
    await locator.waitFor()
    await log()
    if (mode === 'touch') await locator.tap()
    else if (mode === 'keyboard' || mode === 'pad') {
      let steps = 0
      while (!(await locator.evaluate((el) => document.activeElement === el))) {
        if (++steps > 50) throw Error('Keyboard cannot reach ' + id)
        await press('Tab')
      }
      await press('Enter')
    } else await locator.click()
  }
  const snap = async (name) => {
    await log()
    await page.screenshot({
      path: resolve(out, page.viewportSize().width + '-' + name + '.png'),
      animations: 'disabled',
    })
  }
  const data = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), slot)
  return { context, page, click, snap, data, wait, log }
}
async function A(width, height, mode) {
  const { context, page, click, snap, data, wait } = await session(width, height, mode, 'A')
  await snap('title')
  await click('continue')
  await wait('U11')
  await page.waitForSelector('[data-ui="U11"]', { state: 'detached' })
  await snap('lobby')
  const styles = (selectors) =>
    page.evaluate(
      (list) =>
        list.map((selector) => {
          const style = getComputedStyle(document.querySelector(selector))
          return [style.display, style.gap, style.backgroundColor, style.fontSize]
        }),
      selectors,
    )
  results['styling' + width] = await styles(['.dock .flex', '.dock .primary', '.lobbytop'])
  for (const id of ['to6', 'sort', 'hero0']) await click(id)
  await snap('detail')
  results['detail' + width] = await styles(['.dossier', '.crew-strip', '#to8'])
  for (const id of ['to8', 'train', 'source', 'source1', 'party', 'ready', 'launch']) await click(id)
  await wait('U14')
  seen.add('U14')
  seen.add('U11')
  await page.waitForSelector('.warning')
  await snap('battle')
  await wait('U06')
  await click('close')
  await snap('report')
  await click('return')
  await click('train')
  await click('confirm')
  await click('back')
  await snap('roster')
  const { game: g, pages } = await data()
  assert.deepEqual([g.crew[0].lv, g.bag.ink, g.bag.coin, g.bag.ticket], [5, 0, 80, 1])
  assert.ok(pages.at(-1).route.sort)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'hero0')
  results[mode] = {
    lv: g.crew[0].lv,
    bag: g.bag,
    focus: await page.evaluate(() => document.activeElement.id),
  }
  await context.close()
  console.log('A', mode, 'OK')
}
async function journey() {
  const { context, page, click, snap, data, wait, log } = await session(1920, 1080)
  const chain = async (...ids) => {
    for (const id of ids) await click(id)
  }
  await snap('new')
  await click('new')
  await snap('lobby')
  await chain(
    'talk',
    'close',
    'to25',
    'mailfirst',
    'request',
    'close',
    'single',
    'close',
    'home',
    'to14',
    'stop0',
    'party',
  )
  await page.locator('#power').hover()
  await snap('formation')
  await chain('slot0', 'hero1')
  assert.deepEqual((await data()).game.party, [1, 0, 2])
  await chain('slot0', 'hero0', 'ready', 'launch', 'auto')
  await wait('U13')
  await snap('guide')
  await click('skip')
  await wait('P20')
  await snap('loss')
  assert.equal((await data()).game.result.win, false)
  await chain('retry', 'ready', 'launch', 'speed', 'pause', 'to5', 'default', 'cancel', 'back')
  const paused = (await data()).game.fight
  await page.waitForTimeout(400)
  assert.deepEqual((await data()).game.fight, paused)
  await click('resume')
  await page.waitForTimeout(600)
  const mid = (await data()).game.fight
  assert.equal(mid.speed, 2)
  await page.reload()
  await click('continue')
  await wait('P18')
  await wait('U06')
  const paid = await data()
  assert.equal(paid.game.cleared, 1)
  await page.reload()
  await click('continue')
  await wait('P20')
  assert.deepEqual((await data()).game.bag, paid.game.bag)
  await chain('return', 'back')
  for (let i = 1; i <= 5; i++) {
    if (i === 3) await click('tab1')
    await chain('stop' + i, 'party', 'ready', 'launch', 'speed')
    await wait('U06')
    await click('close')
    await log()
    assert.equal((await data()).game.cleared, i + 1)
    if (i < 5) await chain('return', 'back')
    console.log('station', i, 'cleared')
  }
  await click('notice')
  await snap('last-letter')
  const g = (await data()).game
  assert.ok(g.mail.find((m) => m.id === 'reply5').read)
  assert.deepEqual(g.party, [0, 1, 2])
  assert.equal(g.bag.ticket, 0)
  await chain('home', 'to14', 'free', 'party', 'ready', 'launch')
  await wait('U06')
  await chain('close', 'home')
  assert.equal((await data()).game.bag.ticket, 3)
  await snap('dawn')
  await chain('menu', 'to28', 'exchange', 'close', 'home')
  results.journey = {
    wins: g.wins,
    cleared: g.cleared,
    party: g.party,
    mail: g.mail.length,
    xp: g.xp,
    restoredTick: mid.tick,
    losses: 1,
  }
  await context.close()
}
async function tour() {
  const { context, page, click, snap, data, log, wait } = await session(844, 390)
  const chain = async (...ids) => {
    for (const id of ids) await click(id)
  }
  await chain('new', 'to3')
  await page.locator('#name').fill('바다')
  await chain('lead', 'pick1', 'apply')
  assert.equal((await data()).game.profile.name, '바다')
  await chain('menu', 'to4', 'tab1', 'to28', 'back', 'home', 'menu', 'to27', 'stamp', 'close', 'home')
  await chain(
    'menu',
    'to23',
    'itemink',
    'close',
    'home',
    'to25',
    'mailfirst',
    'bulk',
    'close',
    'home',
    'menu',
    'to26',
    'claim',
    'close',
    'home',
  )
  await chain('menu', 'to24', 'shop0', 'max', 'review')
  await snap('order')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('input[type=number]').inputValue(), '5')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'review')
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'shop0')
  await chain(
    'shop0',
    'plus',
    'review',
    'confirm',
    'close',
    'home',
    'to6',
    'to12',
    'tab1',
    'book4',
    'close',
    'home',
  )
  await chain('to21', 'history', 'close', 'five', 'confirm')
  await snap('reveal')
  const before = (await data()).game
  await page.reload()
  await click('continue')
  await wait('P22')
  assert.deepEqual((await data()).game, before)
  await page.waitForSelector('[data-ui="U11"]', { state: 'detached' })
  await snap('draw')
  await chain('draw0', 'home', 'to3', 'lead', 'pick' + before.last[0].id, 'apply')
  await snap('representative')
  await chain(
    'to6',
    'hero0',
    'to8',
    'train',
    'confirm',
    'to9',
    'rank',
    'confirm',
    'back',
    'to10',
    'upgrade',
    'confirm',
    'back',
    'to11',
    'equip0',
    'confirm',
    'back',
    'to13',
    'flower',
    'give',
    'review',
    'confirm',
    'close',
  )
  await snap('gift')
  await chain('notice', 'single', 'close', 'home', 'to5', 'large', 'reduced')
  await page.locator('input[type=range]').press('Home')
  await click('apply')
  await snap('large')
  const tones = await page.evaluate(() => window.tones)
  await chain('to6', 'hero0')
  await snap('detail-large')
  await click('to10')
  assert.equal(await page.evaluate(() => window.tones), tones)
  await snap('large-text')
  await click('home')
  const last = (await data()).game
  assert.ok(last.settings.reduced && last.settings.large && !last.settings.volume)
  assert.equal(last.crew[0].rank, 1)
  assert.equal(last.crew[0].skill, 2)
  await page.evaluate(() => {
    window.pad = Array.from({ length: 16 }, () => ({ pressed: false }))
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{ buttons: window.pad }] })
  })
  const pad = async (i) => {
    await page.evaluate((i) => (window.pad[i].pressed = true), i)
    await page.waitForTimeout(100)
    await page.evaluate((i) => (window.pad[i].pressed = false), i)
    await page.waitForTimeout(80)
  }
  await page.locator('#to6').focus()
  await pad(0)
  await wait('P06')
  await pad(1)
  await wait('P02')
  const start = await page.locator('main').getAttribute('data-render')
  for (let i = 0; i < 10; i++) await chain('to6', 'hero0', 'back', 'home')
  await log()
  results.cleanup = await page.evaluate(
    (start) => ({
      captures: window.captures.size,
      renders: +document.querySelector('main').dataset.render - start,
      subscriptions: document.querySelector('main').dataset.subs,
      dialogs: document.querySelectorAll('aside').length,
      pages: document.querySelectorAll('section').length,
      focus: document.activeElement.id,
    }),
    +start,
  )
  assert.equal(results.cleanup.subscriptions, '1')
  assert.equal(results.cleanup.dialogs, 0)
  assert.equal(results.cleanup.captures, 0)
  results.gamepad = 'simulated A/B/D-pad'
  await chain('to5', 'english', 'apply')
  assert.match(await page.locator('#to14').innerText(), /Depart/)
  await snap('english')
  await chain('duty', 'nextCrew')
  await snap('detail-english')
  await context.close()
}
async function profile() {
  const { context, page, click, wait, snap, data } = await session(1280, 720, 'click', 'E')
  await click('continue')
  for (const id of ['to14', 'stop0', 'party', 'ready', 'launch']) await click(id)
  await page.waitForSelector('[data-ui=U14]', { state: 'detached' })
  await page.evaluate(() => {
    window.samples = []
    let prior
    requestAnimationFrame(function record(t) {
      if (prior) window.samples.push(t - prior)
      prior = t
      if (document.querySelector('.field')) requestAnimationFrame(record)
    })
  })
  await page.waitForSelector('.warning')
  await click('skill1')
  await page.locator('.guarded').first().waitFor()
  await snap('shield')
  const client = await context.newCDPSession(page)
  for (const [width, height, deviceScaleFactor] of [
    [844, 390, 2],
    [1280, 720, 1],
  ]) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: false,
    })
    assert.ok(
      await page.evaluate(() =>
        [...document.querySelectorAll('.actor')].every((el) => {
          const a = el.getBoundingClientRect(),
            p = el.querySelector('.plate').getBoundingClientRect()
          return (
            Math.abs(a.left + a.right - (p.left + p.right)) < 2 &&
            p.top >= 0 &&
            p.right <= innerWidth &&
            a.bottom <= innerHeight
          )
        }),
      ),
    )
  }
  await wait('U06')
  assert.equal(await page.locator('.plate').count(), 0)
  const times = await page.evaluate(() => window.samples.sort((a, b) => a - b))
  results.frame = {
    samples: times.length,
    median: times[Math.floor(times.length * 0.5)],
    p95: times[Math.floor(times.length * 0.95)],
    max: times.at(-1),
  }
  assert.ok((await data()).game.result.win)
  await context.close()
}
async function loadTest() {
  const { context, page, click } = await session(1280, 720)
  const g = fixture('D')
  g.crew = Array.from({ length: 8 }, (_, id) => ({ id, lv: 4, rank: 0, skill: 1, bond: 0 }))
  g.history = Array.from({ length: 10000 }, (_, i) => ({ id: i % 8, fresh: false }))
  await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [slot, save(create(g, 2))])
  await page.reload()
  await click('continue')
  await page.waitForSelector('[data-ui=U11]', { state: 'detached' })
  const measure = async (id, selector) => {
    return page.evaluate(
      async ([id, selector]) => {
        const start = performance.now()
        document.getElementById(id).click()
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        return {
          elapsed: performance.now() - start,
          mounted: document.querySelectorAll(selector).length,
        }
      },
      [id, selector],
    )
  }
  results.roster8 = await measure('to6', '.card')
  await page.locator('#hero7').scrollIntoViewIfNeeded()
  const offset = await page.locator('[data-scroll]').evaluate((el) => el.scrollTop)
  await click('hero7')
  await click('back')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'hero7')
  assert.ok(offset > 0)
  assert.ok(Math.abs((await page.locator('[data-scroll]').evaluate((el) => el.scrollTop)) - offset) <= 1)
  await click('home')
  await click('to21')
  results.journal10000 = await measure('history', '.journal p')
  assert.equal(results.roster8.mounted, 8)
  assert.ok(results.journal10000.mounted <= 12)
  await page.locator('.journal').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await page.locator('.journal p').filter({ hasText: /^1　/ }).waitFor()
  await context.close()
}

async function dutyRoster() {
  const { context, page, click, snap, data } = await session(844, 390, 'touch')
  const g = fixture('D')
  g.crew = Array.from({ length: 8 }, (_, id) => ({ ...g.crew[0], id }))
  g.cleared = 3
  g.crew[7].lv = 5
  g.equipment[0] = 7
  g.profile.name = '해안선의우체국국장입니다'
  await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [slot, save(create(g, 2))])
  await page.reload()
  await click('continue')
  await click('to5')
  await click('large')
  await click('reduced')
  await click('apply')
  await click('quick26')
  await click('home')
  await click('quick24')
  await click('home')
  assert.match(await page.locator('#to14').innerText(), /등불 언덕/)
  await click('to14')
  assert.equal(await page.locator('.route .on').getAttribute('id'), 'stop3')
  await click('home')
  await click('duty')
  await click('prevCrew')
  assert.equal(await page.locator('.crew-strip [aria-pressed=true]').getAttribute('id'), 'crew7')
  assert.deepEqual(await page.locator('dd').allTextContents(), ['28', '115'])
  assert.match(await page.locator('#to9').getAttribute('class'), /priority/)
  await snap('crew-eight')
  await click('nextCrew')
  assert.equal(await page.locator('.crew-strip [aria-pressed=true]').getAttribute('id'), 'crew0')
  for (const m of g.crew) {
    await click('crew' + m.id)
    assert.equal((await data()).pages.at(-1).route.hero, m.id)
    const name = await page.locator('.print img').getAttribute('alt')
    assert.ok((await page.locator('h2').innerText()).includes(name))
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('section button')]
          .filter((b) => {
            const r = b.getBoundingClientRect()
            return (
              r.left < 0 ||
              r.right > innerWidth ||
              r.top < 0 ||
              r.bottom > innerHeight ||
              b.scrollWidth > b.clientWidth + 1 ||
              b.scrollHeight > b.clientHeight + 1
            )
          })
          .map((b) => b.id || b.getAttribute('aria-label')),
      ),
      [],
    )
    if (m.id) await click('assign')
    await click('home')
    assert.ok((await page.locator('#duty').innerText()).includes(name))
    assert.equal((await data()).game.profile.lead, m.id)
    await click('duty')
    assert.equal((await data()).pages.at(-1).route.hero, m.id)
  }
  await page.reload()
  await click('continue')
  await page.waitForSelector('[data-ui="U11"]', { state: 'detached' })
  assert.equal(await page.locator('.crew-strip [aria-pressed=true]').getAttribute('id'), 'crew7')
  await click('to11')
  assert.equal((await data()).pages.at(-1).route.hero, 7)
  await click('home')
  assert.equal((await data()).game.profile.lead, 7)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await click('duty')
  await snap('detail')
  results.duty = { crew: g.crew.length, restoredLead: 7, selectedStation: 3 }
  await context.close()
}

async function canvas() {
  const { context, page, click, snap, data, wait } = await session(1280, 720, 'click', 'A')
  const before = await data()
  const tile = (kind) => page.locator('[data-kind="' + kind + '"]')
  const frame = (kind) => tile(kind).first().locator('iframe').contentFrame()
  const choose = (name) => page.getByRole('button', { name, exact: true }).click()
  const lobby = frame('lobby')
  const detail = frame('dossier')
  const signal = (root) =>
    root.evaluate((el) => getComputedStyle(el).getPropertyValue('--signal').trim())
  await click('openCanvas')
  await lobby.locator('#to14 .boarding').waitFor()
  await detail.locator('.readings').waitFor()
  await page.screenshot({ path: resolve(out, '1280-canvas.png'), animations: 'disabled' })
  await detail.locator('#crew1').click()
  await detail.locator('#assign').click()
  assert.ok(await detail.locator('#assign').isDisabled())
  assert.equal(await lobby.locator('#duty strong').textContent(), '여울')
  await choose('#72efc4')
  await page.getByLabel('모서리', { exact: true }).press('Home')
  assert.equal(await signal(lobby.locator('main')), '#72efc4')
  assert.equal(await lobby.locator('#to14 .boarding').count(), 1)
  for (const name of ['전광판', '분할형', '윤곽선']) await choose(name)
  await lobby.locator('#to14.outlined-control .departures-board').waitFor()
  await detail.locator('.stat-strip').waitFor()
  assert.match(await detail.locator('h2').textContent(), /단비/)
  await page.screenshot({ path: resolve(out, '1280-canvas-custom.png'), animations: 'disabled' })
  const board = page.getByLabel('공간 캔버스', { exact: true })
  const area = await board.boundingBox()
  const end = await tile('dossier').boundingBox()
  await page.keyboard.down('Shift')
  await page.mouse.move(area.x + 8, area.y + 8)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width - 4, end.y + end.height - 4, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await choose('선택 묶기')
  await page.getByLabel('중첩 캔버스', { exact: true }).waitFor()
  assert.match(await detail.locator('h2').textContent(), /단비/)
  await choose('묶음 풀기')
  assert.match(await detail.locator('h2').textContent(), /단비/)
  await choose('기본 배치 복원')
  const handle = board
    .locator('.tile')
    .filter({ has: tile('lobby') })
    .locator('.size-grip')
  const corner = await handle.boundingBox()
  const width = () => tile('lobby').evaluate((el) => el.clientWidth)
  const originalWidth = await width()
  await page.mouse.move(corner.x + 4, corner.y + 4)
  await page.mouse.down()
  await page.mouse.move(corner.x - 40, corner.y - 20, { steps: 4 })
  await page.mouse.up()
  assert.ok((await width()) < originalWidth)
  await choose('배치 실행 취소')
  assert.equal(await width(), originalWidth)
  await tile('ticket').getByLabel('복제').click()
  const copy = tile('ticket').last()
  await copy.getByLabel('원본 디자인 고정').click()
  const sample = copy.locator('iframe').contentFrame()
  await sample.locator('.boarding').waitFor()
  assert.equal(await signal(sample.locator('.specimen')), '#ffe337')
  await frame('ticket').locator('.departures-board').waitFor()
  const left = () => copy.evaluate((el) => el.closest('.tile').style.left)
  const start = await left()
  const box = await copy.locator('[data-move]').boundingBox()
  await page.mouse.move(box.x + 20, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 150, box.y - 120, { steps: 6 })
  await page.mouse.up()
  const moved = await left()
  assert.notEqual(moved, start)
  await choose('배치 실행 취소')
  assert.equal(await left(), start)
  await choose('배치 다시 실행')
  assert.equal(await left(), moved)
  await choose('전체 보기')
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('everlight.uidemo.canvas.v2'))?.workspace.layout.children
        .length === 7,
  )
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('everlight.uidemo.canvas.v2')))
  assert.equal(saved.kind, 'everlight.editor')
  assert.equal(saved.version, 2)
  assert.ok(saved.notes.tools.some((t) => t.kind === 'ticket' && t.properties?.fixed))
  await page.reload()
  await sample.locator('.boarding').waitFor()
  assert.equal(await tile('ticket').count(), 2)
  assert.equal(await left(), moved)
  assert.equal(await copy.getByLabel('원본 디자인 고정').getAttribute('aria-pressed'), 'true')
  await copy.getByLabel('제거').click()
  await choose('추가')
  await choose('대원 초상')
  await frame('portraits').locator('.portrait').first().waitFor()
  assert.equal(await frame('portraits').locator('.portrait').count(), 8)
  await choose('기본 배치 복원')
  assert.equal(await page.locator('.board .tool-host [data-tool]').count(), 6)
  assert.equal(await signal(lobby.locator('main')), '#ffe337')
  for (const name of ['#72efc4', '전광판', '분할형', '윤곽선']) await choose(name)
  await page.getByLabel('모서리', { exact: true }).press('Home')
  await page.locator('#applyDesign').click()
  await wait('P01')
  assert.deepEqual(await data(), before)
  await click('openCanvas')
  await choose('디자인 초기화')
  await page.locator('#exitCanvas').click()
  await click('continue')
  await wait('P02')
  await page.locator('#to14.outlined-control .departures-board').waitFor()
  assert.equal(await signal(page.locator('main')), '#72efc4')
  assert.equal(
    await page.locator('main').evaluate((el) => getComputedStyle(el).getPropertyValue('--corner')),
    '0px',
  )
  await click('to14')
  assert.equal(await page.locator('.route .on').getAttribute('id'), 'stop2')
  await click('home')
  await click('duty')
  await page.locator('.stat-strip').waitFor()
  await snap('custom-detail')
  assert.deepEqual((await data()).game, before.game)
  results.canvas = {
    samples: 5,
    editorVersion: saved.version,
    undoRedo: true,
    groupAndResize: true,
    portraits: 8,
    signal: '#72efc4',
    independentSessions: true,
    preservedLayout: true,
    selectedStop: 2,
  }
  await context.close()
}

async function legacyCanvas() {
  const { context, page, click } = await session(844, 390)
  const key = 'everlight.uidemo.canvas.v1'
  const legacy = JSON.stringify([{ id: 3, kind: 'ticket', x: -12, y: 35, fixed: true }])
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [key, legacy])
  await click('openCanvas')
  const ticket = page.locator('[data-kind=ticket]')
  assert.equal(await ticket.getByLabel('원본 디자인 고정').getAttribute('aria-pressed'), 'true')
  assert.equal(await ticket.evaluate((el) => el.closest('.tile').style.left), '-12px')
  await ticket.getByLabel('원본 디자인 고정').click()
  await page.waitForFunction(() => localStorage.getItem('everlight.uidemo.canvas.v2'))
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), legacy)
  await page.reload()
  assert.equal(await ticket.getByLabel('원본 디자인 고정').getAttribute('aria-pressed'), 'false')
  await page.getByLabel('기본 배치 복원').click()
  await page.frameLocator('[data-kind=lobby] iframe').locator('#duty').waitFor()
  await page.screenshot({ path: resolve(out, '844-canvas.png'), animations: 'disabled' })
  results.canvas.migrated = true
  await context.close()
}
async function boundaries() {
  const { context, page, click, data } = await session(1280, 720, 'click', 'B')
  await click('continue')
  await click('to25')
  await click('mailA')
  await click('bulk')
  await click('close')
  assert.equal((await data()).game.bag.coin, 230)
  await page.reload()
  await click('continue')
  await click('mailD')
  await click('home')
  assert.equal(await page.locator('#to25 .dot').count(), 0)
  await page.keyboard.press('Escape')
  await click('confirm')
  await page.waitForSelector('[data-screen=P01]')
  await page.evaluate((key) => localStorage.setItem(key, '{broken'), slot)
  await page.reload()
  await click('continue')
  await click('close')
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), slot), '{broken')
  await click('new')
  await click('cancel')
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), slot), '{broken')
  await context.close()
}

try {
  if (process.env.DEMO_URL) {
    await canvas()
    await legacyCanvas()
    assert.deepEqual(errors, [])
    await A(1280, 720, 'keyboard')
    const previous = JSON.parse(
      await (
        await import('node:fs/promises')
      ).readFile(resolve(process.env.GAME_OUTPUT, '../runs/results.json'), 'utf8'),
    )
    assert.deepEqual(previous.results.styling1280, results.styling1280)
    assert.deepEqual(previous.results.detail1280, results.detail1280)
    console.log('Development and standalone CSS matched')
  } else {
    const checks = await Promise.allSettled([
      A(844, 390, 'touch'),
      A(1280, 720, 'keyboard'),
      A(1024, 576, 'pad'),
      tour(),
      journey(),
      boundaries(),
    ])
    for (const check of checks) if (check.status === 'rejected') console.error(check.reason)
    assert.ok(checks.every((x) => x.status === 'fulfilled'))
    await profile()
    await loadTest()
    await dutyRoster()
    await canvas()
    await legacyCanvas()
    console.log([...seen].sort(), results)
    assert.equal(seen.size, 43)
    assert.deepEqual(errors, [])
    await writeFile(
      resolve(out, 'results.json'),
      JSON.stringify({ results, seen: [...seen].sort(), errors }, null, 2),
    )
  }
} finally {
  await browser.close()
}
