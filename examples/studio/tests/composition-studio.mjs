import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { browserTest } from './browser.mjs'
import { measureRGB, compare } from '../../../tests/pixels.mjs'

const dir = process.env.OUT ?? 'artifacts/composition'
await mkdir(dir, { recursive: true })
const file = process.env.WORLD ?? '01-boreal'
assert.match(file, /^\d\d-[a-z0-9-]+$/)
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } })
  const errors = []
  let workers = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('worker', () => workers++)
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID/.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
        ),
    )
  try {
    await page.goto(
      url + '/examples/studio/index.html?world=' + file + '.json' + (process.env.GL ? '&gl' : ''),
    )
    await button('속성 (I)').click({ timeout: 90000 })
    await button('합성').click()
    const toggle = page.getByLabel('시뮬레이션 적용')
    await toggle.waitFor()
    const count = workers
    const download = async (selector, path) => {
      const [asset] = await Promise.all([page.waitForEvent('download'), selector.click()])
      await asset.saveAs(path)
      return readFile(path)
    }
    const shot = async (label) => {
      await settle()
      await page.locator('.notice').waitFor({ state: 'hidden' })
      await page.screenshot({ path: dir + '/' + file + '-' + label + '.png' })
      return download(button('캡처'), dir + '/' + file + '-frame-' + label + '.png')
    }
    await button('최대 변화로 이동').click()
    // Allow the same view to finish streaming before the edit comparison.
    const warm = await download(button('캡처'), dir + '/' + file + '-frame-warm.png')
    const active = await shot('active')
    const repeat = measureRGB(warm, active)
    assert.equal(await toggle.isChecked(), true)
    const curve = page.getByLabel('합성 그래프 시각')
    const peak = Number(await curve.inputValue())
    assert.ok(peak > 0)
    const read = () => page.locator('.signal-list output').allTextContents()
    const values = await read()
    await toggle.uncheck()
    const base = await shot('base')
    assert.notDeepEqual(await read(), values)
    const change = measureRGB(active, base)
    assert.ok(change.mean > 0.3, JSON.stringify(change))
    await button('실행 취소').click()
    await settle()
    assert.equal(await toggle.isChecked(), true)
    assert.deepEqual(await read(), values)
    const undo = compare(active, await shot('undo'))
    await page.getByRole('slider', { name: '변화 강도' }).fill('1.4')
    await settle()
    assert.notDeepEqual(await read(), values)
    const save = (label = 'saved') =>
      download(
        page.locator('aside .file-actions button').first(),
        dir + '/' + file + '-' + label + '.json',
      )
    await curve.fill('120')
    await settle()
    const noCue = await read()
    await curve.fill('48')
    await button('구름 걷기 추가').click()
    await curve.fill('120')
    await settle()
    const withCue = await read()
    assert.ok(Number(withCue[0]) < Number(noCue[0]), 'Event did not reduce clouds')
    const saved = JSON.parse(await save())
    assert.equal(saved.simulation.intensity, 1.4)
    assert.deepEqual(saved.simulation.inputs, [{ at: 2, event: 'sunbreak' }])
    await button('00:02:00 이벤트 삭제').click()
    await settle()
    assert.deepEqual(await read(), noCue)
    await button('실행 취소').click()
    await settle()
    assert.deepEqual(await read(), withCue)
    const rules = page.locator('.rule-editor')
    const openRule = async (text) => {
      const summary = rules.locator('summary').filter({ hasText: text })
      await summary.click()
      return summary.locator('..')
    }
    const commit = async (scope, name, value) => {
      const input = scope.getByRole('spinbutton', { name, exact: true })
      await input.fill(String(value))
      await input.press('Enter')
      await settle()
    }
    const recurring = await openRule('초마다')
    const period = await recurring.getByLabel('반복 간격').evaluate((el) => el.valueAsNumber)
    await curve.fill(String((period + 4) * 24))
    await commit(recurring, '발동 확률', 0)
    const miss = await read()
    await commit(recurring, '발동 확률', 100)
    const hit = await read()
    assert.notDeepEqual(miss, hit)
    await commit(recurring, '지속 시간', 4)
    assert.deepEqual(await read(), miss)
    const opening = await openRule('구름 걷기')
    await commit(opening, '대기 시간', 1.25)
    const rulesDoc = JSON.parse(await save('rules'))
    const [front, repeatRule, eventRule] = rulesDoc.simulation.game.entities[0].rules
    assert.deepEqual([front.id, repeatRule.id, eventRule.id], ['front', 'followUp', 'sunbreak'])
    assert.equal(await opening.locator('summary').getAttribute('title'), 'sunbreak')
    assert.equal(repeatRule.effects[0].probability, 1)
    assert.equal(repeatRule.effects[0].effects[0].duration, 4)
    assert.equal(eventRule.effects[0].effects[1].effects[0].duration, 1.25)
    await rules.scrollIntoViewIfNeeded()
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: dir + '/' + file + '-rules.png' })
    await button('실행 취소').click()
    await settle()
    assert.equal(await opening.getByLabel('대기 시간').inputValue(), '1.5')
    await page.locator('.signal-list button').last().click()
    await curve.fill('0')
    await settle()
    assert.equal(await curve.inputValue(), '0')
    await curve.fill(String(peak))
    await settle()
    assert.equal(workers, count)
    await page.setViewportSize({ width: 860, height: 640 })
    await settle()
    assert.equal(await page.locator('aside').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await page.screenshot({ path: dir + '/' + file + '-small.png' })
    assert.deepEqual(errors, [])
    const result = {
      file,
      device: await page.locator('.backend').innerText(),
      peak,
      values,
      change,
      undo,
      repeat,
      noCue,
      withCue,
      miss,
      hit,
      workers,
    }
    await writeFile(dir + '/' + file + '-studio.json', JSON.stringify(result, null, 2))
    console.log(result)
  } catch (error) {
    await page.screenshot({ path: dir + '/' + file + '-failure.png' })
    console.error(errors, await page.locator('body').innerText())
    throw error
  }
})
