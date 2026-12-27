import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
const out = 'artifacts/semantic-spatial-interface/v3/web'
mkdirSync(out, { recursive: true })
const result = await build({
  entryPoints: ['scripts/v3-web-context.ts'],
  platform: 'browser',
  bundle: true,
  write: false,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const failures = []
  await context.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="ko"><meta charset="utf-8"><body></body></html>',
    }),
  )
  const pages = await Promise.all(
    ['React', 'JSX', 'function'].map(async (name) => {
      const page = await context.newPage()
      page.setDefaultTimeout(6500)
      page.on('pageerror', (e) => {
        failures.push(e.message)
        console.error(e.message)
      })
      await page.goto('http://localhost/' + name)
      await page.addStyleTag({ path: 'docs/features/semantic-spatial-interface/v3/web/layout.css' })
      await page.addScriptTag({ content: result.outputFiles[0].text })
      return page
    }),
  )
  const [react, jsx, fn] = pages
  const call = (page, name = 'state') => page.evaluate((method) => window.fixture[method](), name)
  const row = (page, id) => page.locator('section button').nth(id - 1)
  const selected = async (page, id) =>
    page.waitForFunction(
      (id) => document.querySelectorAll('section button')[id - 1].textContent.startsWith('✓ '),
      id,
    )
  const translated = jsx.locator('.vehicle-status strong')
  assert.match(await translated.textContent(), /Radaufhängung.*측정값/)
  const lines = await translated.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = node.parentElement.getBoundingClientRect()
    const rects = Array.from(range.getClientRects())
    return rects.every((r) => r.left >= box.left && r.right <= box.right) ? rects.length : 0
  })
  assert.ok(lines >= 3)
  await row(jsx, 35).focus()
  await row(fn, 60).focus()
  const before = await Promise.all([call(jsx), call(fn)])
  await row(react, 7).click()
  await Promise.all(pages.map((page) => selected(page, 7)))
  for (const [i, page] of [jsx, fn].entries()) {
    const after = await call(page)
    assert.equal(after.focus, before[i].focus)
    assert.equal(after.top, before[i].top)
    assert.equal(after.selection, 'shield-7')
    assert.deepEqual(after.events, [])
  }
  await call(fn, 'detach')
  await row(react, 12).click()
  await Promise.all([selected(react, 12), selected(jsx, 12)])
  assert.equal((await call(fn)).subscriptions, 0)
  assert.equal((await call(fn)).selection, 'shield-7')
  const text = jsx.getByRole('textbox')
  await jsx.bringToFront()
  await text.focus()
  const cdp = await context.newCDPSession(jsx)
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
  assert.equal(await text.inputValue(), '한')
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await jsx.keyboard.press('Escape')
  assert.equal(await text.inputValue(), '')
  assert.equal((await call(jsx)).events.filter((e) => e.kind === 'commit').length, 0)
  await text.fill('검색 중')
  const identity = await text.elementHandle()
  for (const change of ['language', 'theme', 'pad', 'invalid', 'swap']) {
    const answer = await call(jsx, change)
    if (change === 'invalid') assert.equal(answer, 'ui.duplicateKey')
    assert.equal(await identity.evaluate((el) => el === document.activeElement && el.isConnected), true)
    assert.equal(await text.inputValue(), '검색 중')
    if (change === 'language') assert.match(await row(jsx, 12).textContent(), /Shield 12/)
    if (change === 'theme')
      assert.equal(
        await jsx.locator('aside button').evaluate((el) => el.style.color),
        'rgb(113, 152, 190)',
      )
    if (change === 'invalid')
      assert.equal(await jsx.locator('aside button').textContent(), 'Inspect (A)')
  }
  await row(react, 7).click()
  await selected(react, 7)
  await jsx.waitForFunction(() => window.fixture.state().foreign > 0)
  await row(fn, 10).click()
  await selected(fn, 10)
  assert.equal((await call(react)).selection, 'shield-7')
  for (const page of pages) assert.equal((await call(page)).requests, 0)
  const hostAction = jsx.getByRole('button', { name: 'Inspect at harbor' })
  await hostAction.focus()
  await call(jsx, 'accept')
  const state = await call(jsx)
  assert.equal(state.events.filter((e) => e.kind === 'activate').length, 1)
  assert.equal(state.events.filter((e) => e.kind === 'commit').length, 0)
  assert.equal(state.selection, 'shield-20')
  const residual = await Promise.all(pages.map((page) => call(page, 'close')))
  assert.deepEqual(residual, [0, 0, 0])
  assert.deepEqual(failures, [])
  const summary = {
    browser: browser.version(),
    pages: pages.length,
    selected: 'shield-7',
    detached: 'shield-7',
    world: state.world,
    lineBoxes: lines,
    equipmentRequests: 0,
    imeCommits: 0,
    focusPreserved: true,
    residual,
  }
  writeFileSync(out + '/context.json', JSON.stringify(summary, null, 2))
  console.log(summary)
} finally {
  await browser.close()
}
