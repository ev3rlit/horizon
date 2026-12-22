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
    else if (mode === 'keyboard') {
      let steps = 0
      while (!(await locator.evaluate((el) => document.activeElement === el))) {
        if (++steps > 50) throw Error('Keyboard cannot reach ' + id)
        await page.keyboard.press('Tab')
      }
      await page.keyboard.press('Enter')
    } else await locator.click()
  }
  const snap = async (name) => {
    await log()
    await page.screenshot({ path: resolve(out, width + '-' + name + '.png'), animations: 'disabled' })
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
  for (const id of [
    'to6',
    'sort',
    'hero0',
    'to8',
    'train',
    'source',
    'source1',
    'party',
    'ready',
    'launch',
  ])
    await click(id)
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
  results[mode] = {
    lv: g.crew[0].lv,
    bag: g.bag,
    focus: await page.evaluate(() => document.activeElement.id),
  }
  await context.close()
  console.log('A', mode, 'OK')
}
try {
  await Promise.all([A(844, 390, 'touch'), A(1280, 720, 'keyboard')])
  assert.deepEqual(errors, [])
  await writeFile(
    resolve(out, 'results.json'),
    JSON.stringify({ results, seen: [...seen].sort(), errors }, null, 2),
  )
} finally {
  await browser.close()
}
