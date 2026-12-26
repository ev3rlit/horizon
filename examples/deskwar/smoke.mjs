/** Play the offline build through DOM inputs only. @module */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
const dir = new URL('../../artifacts/deskwar/', import.meta.url)
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' },
)
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, offline: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(new URL('DeskWar.html', dir).href)
  const capture = (name) => page.screenshot({ path: fileURLToPath(new URL(name + '.png', dir)) })
  const unit = page.locator('.badge.ally:not(.base)').first()
  await unit.waitFor({ timeout: 15000 })
  await capture('strategy')
  const rect = await unit.boundingBox()
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height + 22)
  await page.locator('#detail').filter({ hasText: '스테이플러' }).waitFor()
  await page.keyboard.press('c')
  await page.locator('#lens').filter({ hasText: '전략' }).waitFor()
  await page.waitForTimeout(300)
  await capture('macro')
  await page.keyboard.press('Home')
  await page.mouse.move(100, 150)
  await page.mouse.down()
  await page.mouse.move(710, 690, { steps: 6 })
  await page.mouse.up()
  await page.locator('#detail').filter({ hasText: '6개' }).waitFor()
  await page.getByRole('button', { name: /가위/ }).click()
  await page.locator('#count').filter({ hasText: '7 /' }).waitFor()
  await page.keyboard.press('a')
  const hq = await page.locator('.base.enemy').boundingBox()
  await page.mouse.click(hq.x + hq.width / 2, hq.y + hq.height + 50, { button: 'right' })
  await page.locator('#modal[open]').waitFor({ timeout: 120000 })
  assert.match(await page.locator('#title').innerText(), /승리/)
  await capture('victory')
  await page.locator('#restart').click()
  await page.locator('#time').filter({ hasText: '00:00' }).waitFor()
  assert.equal(await page.locator('#stock').innerText(), '65')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
