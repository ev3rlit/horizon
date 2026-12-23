import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = resolve(process.env.OUT ?? 'artifacts/metrics')
const url = pathToFileURL(join(root, 'index.html')).href
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath =
  process.env.CHROMIUM_PATH ??
  (!existsSync(chromium.executablePath()) && existsSync(chrome) ? chrome : undefined)
test('offline encounter is responsive, binds a real clock and restores a saved generation after reload', async () => {
  const browser = await chromium.launch({ headless: true, executablePath, chromiumSandbox: true })
  try {
    const page = await browser.newPage({ locale: 'ko-KR', reducedMotion: 'reduce' })
    page.setDefaultTimeout(4500)
    const issues = []
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) issues.push(r.url())
    })
    await page.context().setOffline(true)
    await page.goto(url)
    const text = (id) => page.locator('#' + id).textContent()
    const button = (key) => page.locator('[data-action="' + key + '"]')
    const click = (key) => button(key).click()
    const values = () => Promise.all(['clock', 'dps', 'damage', 'quest'].map(text))
    assert.deepEqual(issues, [])
    assert.deepEqual(await values(), ['12.0', '30', '150', '12'])
    assert.equal(await button('restore').isDisabled(), true)
    assert.match(await text('rows'), /피해 \+100 · 처치 \+12/)
    await mkdir(join(root, 'browser'), { recursive: true })
    for (const [width, height] of [
      [1440, 960],
      [768, 1050],
      [375, 812],
      [320, 720],
    ]) {
      await page.setViewportSize({ width, height })
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      const problems = await page.evaluate(() => {
        const failures = []
        if (document.documentElement.scrollWidth > innerWidth) failures.push('page overflows')
        for (const el of document.querySelectorAll(
          'button,.panel,.summary,.timeline,.history,.row,.plot',
        )) {
          const r = el.getBoundingClientRect()
          if (getComputedStyle(el).display === 'contents') continue
          if (r.x < 0 || r.right > innerWidth + 0.5 || el.scrollWidth > el.clientWidth + 1)
            failures.push(el.outerHTML.slice(0, 60))
          if (el.tagName === 'BUTTON' && (r.height < 44 || r.width < 44))
            failures.push('small ' + el.dataset.action)
        }
        if (document.querySelectorAll('#chart path').length < 5) failures.push('missing plot')
        if (!document.querySelector('#landscape use')) failures.push('missing landscape')
        return failures
      })
      await page.screenshot({ path: join(root, 'browser', width + '.png'), fullPage: true })
      assert.deepEqual(problems, [], String(width))
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.locator('#chart').hover()
    assert.match(await page.locator('#cursor output').innerText(), /DPS/)
    const chart = page.locator('#chart')
    assert.match(await chart.getAttribute('aria-label'), /15.0초에 10 DPS, 17.0초에 0 DPS/)
    const preview = await chart.locator('[data-preview]').boundingBox()
    await page.mouse.move(preview.x + preview.width * 0.8, preview.y + 10)
    assert.match(await page.locator('#cursor output').innerText(), /16.0초 · 예상 10 DPS/)
    assert.doesNotMatch(await text('rows'), /15.0초|17.0초/)
    await click('save')
    assert.equal(await button('restore').isEnabled(), true)
    assert.equal(await text('save-status'), '12.0초 저장됨')
    await click('next')
    assert.deepEqual(await values(), ['15.0', '10', '150', '12'])
    await click('next')
    assert.deepEqual(await values(), ['17.0', '0', '150', '12'])
    assert.equal(await button('next').isDisabled(), true)
    assert.match(await text('rows'), /피해 만료/)
    await click('one')
    assert.equal(await text('quest'), '13')
    await click('finish')
    assert.equal(await text('quest'), '30')
    assert.equal(await text('lifetime'), '48마리')
    assert.equal(await button('one').isDisabled(), true)
    assert.match(await text('quest-state'), /완료/)
    await page.screenshot({ path: join(root, 'browser', 'completed.png'), fullPage: true })
    await click('restore')
    assert.deepEqual(await values(), ['12.0', '30', '150', '12'])
    assert.equal(await button('one').isEnabled(), true)
    await click('sword')
    assert.match(await text('rows'), /피해 \+150/)
    await click('bow')
    assert.deepEqual(await values(), ['12.2', '60', '300', '12'])
    await click('save')
    await page.reload()
    await click('restore')
    assert.deepEqual(await values(), ['12.2', '60', '300', '12'])
    await click('reset')
    await click('step')
    assert.equal(await text('clock'), '13.0')
    await button('toggle').focus()
    await page.keyboard.press('Space')
    await page.waitForFunction(() => Number(document.querySelector('#clock').textContent) > 13)
    await click('toggle')
    assert.equal(await text('status'), '일시정지')
    await page.setViewportSize({ width: 375, height: 812 })
    await click('reset')
    await click('next')
    assert.equal(await text('dps'), '10')
    await click('finish')
    assert.equal(await text('quest'), '30')
    await click('restore')
    assert.deepEqual(await values(), ['12.2', '60', '300', '12'])
    await page.evaluate(() => {
      const key = 'everlight.metrics.forest.v1'
      const json = localStorage.getItem(key)
      localStorage.setItem(key, json.replace('"owner":"Ranger"', '"owner":"Mage"'))
    })
    await page.reload()
    await click('step')
    await click('restore')
    assert.deepEqual(await values(), ['13.0', '30', '150', '12'])
    assert.match(await text('notice'), /현재 상태를 유지/)
    assert.deepEqual(issues, [])
    console.log(browser.version(), join(root, 'browser'))
  } finally {
    await browser.close()
  }
})
