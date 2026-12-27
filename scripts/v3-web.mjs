import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
const out = 'artifacts/semantic-spatial-interface/v3/web'
mkdirSync(out, { recursive: true })
const common = { bundle: true, write: false, jsx: 'automatic', platform: 'browser', metafile: true }
const code = (await build({ ...common, entryPoints: ['scripts/v3-web-fixture.tsx'] })).outputFiles[0]
  .text
for (const entry of ['dom', 'canvas-v3']) {
  const built = await build({ ...common, entryPoints: ['packages/game-ui/src/' + entry + '.ts'] })
  assert.ok(
    !Object.keys(built.metafile.inputs).some(
      (k) => k.includes('node_modules/react') || k.includes('packages/editor'),
    ),
  )
}
const css = readFileSync('docs/features/semantic-spatial-interface/v3/web/layout.css', 'utf8')
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const logs = []
try {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      reducedMotion: 'reduce',
      locale: 'ko-KR',
    })
    page.setDefaultTimeout(3500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setContent(
      '<!doctype html><html lang="ko"><meta charset="utf-8"><style>' +
        css +
        'body{margin:0;display:flex;gap:6px;flex-wrap:wrap}#bag{overflow:auto;width:310px;height:180px}#web{width:488px;flex:none}</style><div id="dom"></div><div id="react"></div><canvas id="canvas"></canvas><div id="bag"></div><div class="vehicle-mount" id="web"></div></html>',
    )
    await page.addScriptTag({ content: code })
    assert.deepEqual(errors, [])
    const events = () => page.evaluate(() => window.sample.events)
    const reset = () =>
      page.evaluate(() => {
        window.sample.events.length = 0
      })
    const action = (id) => page.locator('#dom [data-key="' + id + '"]')
    const buy = action('buy')
    const ax = await page.locator('body').ariaSnapshot()
    for (const phrase of [
      'slider "밝기"',
      'button "두 개 구매"',
      'textbox "운전자"',
      'meter "내구도"',
    ]) {
      assert.equal(ax.split('- region "bag"')[0].split(phrase).length - 1, 3, phrase + ' ' + ax)
    }
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Accessibility.enable')
    const tree = await cdp.send('Accessibility.getFullAXTree')
    const decoded = tree.nodes.filter((n) => !n.ignored && n.name?.value === '두 개 구매')
    assert.equal(decoded.filter((n) => n.role.value === 'button').length, 3)
    writeFileSync(out + '/roles-' + width + '.txt', ax)
    const volume = action('volume')
    for (const id of ['dom', 'react', 'canvas']) {
      const control = page.getByRole('region', { name: id, exact: true }).getByRole('slider')
      await control.evaluate((el) => {
        el.value = '65'
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }
    assert.deepEqual(
      (await events()).filter((x) => x.event.kind === 'commit').map((x) => [x.host, x.event.value]),
      [
        ['dom', 65],
        ['react', 65],
        ['canvas', 65],
      ],
    )
    await reset()
    await volume.focus()
    await volume.evaluate((el) => {
      el.value = '32'
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.keyboard.press('Escape')
    assert.equal(await volume.inputValue(), '40')
    assert.equal((await events()).filter((x) => x.event.kind === 'commit').length, 0)
    await reset()
    const text = action('text')
    await text.focus()
    await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
    await text.evaluate((el) =>
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })),
    )
    assert.equal((await events()).filter((x) => x.event.kind === 'commit').length, 0)
    await cdp.send('Input.insertText', { text: '한글' })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    assert.deepEqual(
      (await events()).filter((x) => x.event.kind === 'commit').map((x) => x.event.value),
      ['한글'],
    )
    await reset()
    await buy.scrollIntoViewIfNeeded()
    const position = await buy.boundingBox()
    await page.mouse.move(position.x + 30, position.y + 18)
    for (const mutation of ['color', 'quantity', 'generation', 'modal', 'revoke']) {
      await page.mouse.down()
      await page.evaluate((m) => {
        const s = window.sample
        if (m === 'color') s.render({ color: '#555555' })
        if (m === 'quantity') {
          s.render({ value: 1 })
          s.render()
        }
        if (m === 'generation') {
          s.render({ generation: 2 })
          s.render()
        }
        if (m === 'modal') {
          s.render({}, true)
          s.render()
        }
        if (m === 'revoke') s.dom.invalidate()
      }, mutation)
      await page.mouse.up()
      assert.equal((await events()).length, mutation === 'color' ? 1 : 0, mutation)
      await reset()
    }
    await buy.click()
    await buy.press('Enter')
    await buy.tap()
    await buy.evaluate((el) => el.click())
    await buy.focus()
    await page.evaluate(() => {
      const host = window.sample.dom
      host.pollPad([{ pressed: true }])
      host.pollPad([{ pressed: true }])
      host.pollPad([])
    })
    assert.equal((await events()).length, 5, JSON.stringify(await events()))
    await reset()
    await buy.focus()
    await page.evaluate(() => window.sample.render({}, true))
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'accept')
    await buy.evaluate((el) => el.click())
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'accept')
    await page.keyboard.press('Escape')
    assert.deepEqual(
      (await events()).map((x) => x.action),
      ['close'],
    )
    await page.evaluate(() => window.sample.render())
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'buy')
    assert.equal(await page.evaluate(() => window.sample.leaked), 0)
    await reset()
    const row = (n) => page.locator('#bag [data-key="shield-' + n + '"]')
    await row(0).dragTo(row(1))
    assert.deepEqual(
      (await events()).map((x) => x.event.target),
      ['shield-1'],
    )
    await row(2).press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.deepEqual(
      (await events()).map((x) => x.event.target),
      ['shield-1', 'shield-3'],
    )
    await reset()
    await row(2).press('Enter')
    await page.keyboard.press('Escape')
    assert.equal((await events()).length, 0)
    await page.evaluate(() => window.sample.select('shield-1'))
    await page.locator('#bag').evaluate((el) => {
      el.scrollTop = 1600
    })
    await row(1).waitFor({ state: 'detached' })
    await page.evaluate(() => window.sample.reorder())
    await page.locator('#bag').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await row(1).waitFor()
    assert.equal(await row(1).textContent(), 'shield-1 ★*')
    const rowBox = await row(1).boundingBox()
    await page.mouse.move(rowBox.x + 12, rowBox.y + 15)
    await page.mouse.down()
    await page.evaluate(() => window.sample.remove('shield-1'))
    await page.mouse.up()
    assert.equal((await events()).length, 0)
    const pixels = await page.locator('#canvas').evaluate((el) => {
      const ctx = el.getContext('2d')
      return [10, 286, 295].map((x) => [...ctx.getImageData(x, 260, 1, 1).data])
    })
    assert.deepEqual(pixels, [
      [64, 128, 160, 255],
      [0, 0, 0, 0],
      [0, 255, 255, 255],
    ])
    const columns = await page.locator('#web').evaluate((el) => {
      const button = el.querySelector('button')
      button.focus()
      return [488, 180, 488].map((w) => {
        el.style.width = w + 'px'
        return [
          getComputedStyle(el.firstElementChild).gridTemplateColumns.split(' ').length,
          document.activeElement === button,
        ]
      })
    })
    assert.deepEqual(columns, [
      [3, true],
      [1, true],
      [3, true],
    ])
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
      document.documentElement.dir = 'rtl'
    })
    await page.screenshot({ path: out + '/viewport-' + width + '.png', fullPage: true })
    const stats = await page.evaluate(() => {
      const s = window.sample
      const stats = { dom: s.dom.metrics, bag: s.bag.metrics }
      s.dispose()
      return stats
    })
    assert.equal(await page.locator('[data-everlight-input]').count(), 0)
    assert.deepEqual(errors, [])
    const result = { width, height, stats, columns, pixels, roles: decoded.length, errors }
    logs.push(result)
    console.log(result)
    await page.close()
  }
  writeFileSync(out + '/browser.json', JSON.stringify({ browser: browser.version(), logs }, null, 2))
} finally {
  await browser.close()
}
