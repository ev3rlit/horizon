// Browser-only acceptance against the immutable legacy example. No training host.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'

const root = resolve(import.meta.dirname, '../../../..')
const sample = resolve(root, 'artifacts/spellimals-learning/03')
const out = join(root, 'artifacts/rl-editor-03/workspace')
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHROMIUM_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', (err) => {
    console.error(err)
    errors.push(err.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text().slice(0, 240))
  })
  const test = (id) => page.getByTestId('rl-' + id)
  const shot = (name) => page.screenshot({ path: join(out, name + '.png') })
  const url = new URL(process.argv[2] || 'http://127.0.0.1:5743/')
  await page.goto(new URL('?project=open', url).href)
  await page.getByTestId('open-rl').click()
  await test('editor').waitFor()
  await shot('open')
  await test('files').setInputFiles(sample)
  await test('status').waitFor()

  await page.locator('[data-rl-painted="0"]').waitFor()
  await shot('first')
  const left = test('panel-0'),
    right = test('panel-1')
  const key = await left.getAttribute('data-rl-key')
  assert.match(await left.innerText(), /1,694.*7\/42/)
  assert.match(await right.innerText(), /0 · 새 친구/)
  assert.match(await right.innerText(), /830틱/)
  assert.match(await right.innerText(), /\+0.1/)
  assert.match(await right.innerText(), /12\/42/)
  await test('branch').click()
  const alternative = test('alternative')
  assert(!(await alternative.locator('option').allTextContents()).some((text) => text.startsWith('0 ·')))
  const action = await alternative.inputValue()
  await test('fork').click()
  await test('branches').waitFor()
  const branches = await test('branches').locator('code').allTextContents()
  assert.deepEqual(
    branches.map((line) => line.split(' → ')[0]),
    ['0', action],
  )
  assert.equal(await left.getAttribute('data-rl-key'), key)
  await shot('branch')
  await test('fork').click()
  await test('decision').click()
  await test('branch').click()
  assert.equal(await test('branches').count(), 0)
  assert.equal(await test('fork').isEnabled(), true)
  await test('decision').click()
  await test('play').click()
  await page.waitForFunction(
    () => Number(document.querySelector('[data-rl-frame]')?.dataset.rlFrame) > 5,
  )
  await test('play').click()
  await page.getByLabel('화면 배속').selectOption('4')
  await page.getByLabel('전투 프레임').press('End')
  assert.equal(await right.locator('canvas').getAttribute('data-rl-frame'), '830')
  assert.equal(await right.getByRole('status').count(), 0)
  await page.getByLabel('전투 프레임').press('Home')
  assert.equal(await right.locator('canvas').getAttribute('data-rl-frame'), '0')
  await page.getByTestId('rl-compare').click()
  await page.keyboard.press('ArrowRight')
  await page.locator('[data-rl-painted="4"]').waitFor()
  await page.keyboard.press('ArrowLeft')
  await page.locator('[data-rl-painted="0"]').waitFor()
  await test('pin-0').click()
  await test('slot-B').click()
  assert.equal(await left.getAttribute('data-rl-key'), key)
  assert.equal(await right.getAttribute('data-rl-slot'), 'B')
  await test('latest-1').click()
  assert.equal(await left.getAttribute('data-rl-key'), key)
  await shot('split')
  await page.locator('[data-rl-index="12"]').click()
  assert.match(await right.innerText(), /합계 \+1.3/)
  await test('pin-0').click()
  await page.locator('[data-rl-index="0"]').click()
  await test('fields').click()
  await page.getByLabel('관측 필드 검색').fill('round')
  assert.match(await page.locator('.rl-fields').innerText(), /round/)
  await test('training').click()
  assert.match(await test('metrics').innerText(), /미기록/)
  await test('compare').click()
  await shot('compare')
  assert.match(await page.locator('[data-probe="6"]').innerText(), /수수[\s\S]*누룽지/)
  await test('evidence').click()
  await shot('checks')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('narrow')
  assert.equal(await page.locator('.rl-editor').evaluate((n) => n.clientWidth >= n.scrollWidth), true)
  await test('arena').click()
  await page.getByText('1~12틱', { exact: true }).click()
  assert.deepEqual(
    await test('arena-table').locator('table').first().locator('tbody td:last-child').allTextContents(),
    ['1', '0'],
  )
  await page.getByText('13~24틱', { exact: true }).click()
  assert.deepEqual(
    await test('arena-table').locator('table').first().locator('tbody td:last-child').allTextContents(),
    ['0', '0'],
  )
  await page.setViewportSize({ width: 1280, height: 800 })
  if (process.argv[3]) {
    await test('files').setInputFiles(resolve(process.argv[3]))
    await page.locator('[data-rl-painted="0"]').waitFor()
    await test('training').click()
    await shot('reopened')
    console.log(await test('metrics').innerText())
    assert.match(await test('metrics').innerText(), /갱신 후 정책 1/)
    await test('fields').click()
    const normalized = page.locator('.rl-fields tbody td:last-child').first()
    assert(Number.isFinite(Number(await normalized.innerText())))
    await test('compare').click()
    assert.equal(await page.locator('[data-probe]').count(), 64)
    await test('arena').click()
  }
  // Simulate a device without a renderer. The controls and record inspector stay usable.
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await test('files').setInputFiles(sample)
  await page
    .getByText(/화면을 그릴 수 없습니다/)
    .first()
    .waitFor()
  await test('fields').click()
  await page.getByLabel('관측 필드 검색').fill('round')
  assert.match(await page.locator('.rl-fields').innerText(), /round/)
  await page.getByLabel('관측 필드 검색').press('ArrowRight')
  assert.equal(await page.locator('[data-rl-painted="0"]').count(), 1)
  await shot('fallback')
  assert.deepEqual(errors, [])
  console.log(browser.version(), 'P1-A/B/C/D, P4-A browser smoke passed', out)
} finally {
  await browser.close()
}
