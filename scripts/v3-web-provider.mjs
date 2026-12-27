import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
const out = 'artifacts/semantic-spatial-interface/v3/web'
mkdirSync(out, { recursive: true })
const result = await build({
  entryPoints: ['scripts/v3-web-provider.tsx'],
  bundle: true,
  write: false,
  outdir: 'dist',
  jsx: 'automatic',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
})
const browser = await chromium.launch({
  headless: true,
  channel: process.env.CHROME_CHANNEL || 'chrome',
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.setDefaultTimeout(4000)
  await page.setContent(
    '<!doctype html><html lang="ko"><meta charset="utf-8"><div class="vehicle-mount" id="app" style="width:488px"></div></html>',
  )
  await page.addStyleTag({ content: result.outputFiles.find((f) => f.path.endsWith('.css')).text })
  await page.addScriptTag({ content: result.outputFiles.find((f) => f.path.endsWith('.js')).text })
  assert.deepEqual(errors, [])
  const call = (method, ...args) =>
    page.evaluate(([method, args]) => window.providerSample[method](...args), [method, args])
  const button = page.getByRole('button', { name: '차량 A 상세' })
  const meter = page.getByRole('meter', { name: '내구도' })
  assert.equal(await meter.getAttribute('value'), '75')
  assert.equal(await button.isEnabled(), true)
  await button.focus()
  await call('capture')
  await call('refresh')
  for (const width of [180, 488]) {
    await page.locator('#app').evaluate((el, w) => {
      el.style.width = w + 'px'
    }, width)
    const columns = await page
      .locator('.vehicle-status')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
    assert.equal(columns, width === 180 ? 1 : 3)
    assert.ok(await button.evaluate((el) => document.activeElement === el))
  }
  await call('change')
  assert.equal(await meter.getAttribute('value'), '40')
  assert.equal(await call('late'), false)
  const initial = await call('report')
  assert.ok(initial.renders >= 4)
  assert.deepEqual(initial.events, [])
  assert.equal(initial.subscriptions, 1)
  await button.click()
  await call('capture')
  await call('grant', false, false)
  await button.click()
  assert.equal(await call('late'), false)
  await call('grant', false)
  assert.equal(await button.isDisabled(), true)
  await call('grant', true)
  assert.equal(await button.isEnabled(), true)
  assert.equal(await call('late'), false)
  await call('capture')
  await call('remove')
  await page.getByText('실행 보류').waitFor()
  assert.equal(await call('late'), false)
  await call('refresh')
  await call('capture')
  await call('detach')
  assert.equal((await call('report')).subscriptions, 0)
  assert.equal(await call('late'), false)
  await call('refresh')
  assert.equal((await call('report')).subscriptions, 1)
  await call('capture')
  await call('revoke')
  assert.equal(await button.count(), 0)
  assert.equal(await call('late'), false)
  const report = await call('report')
  assert.deepEqual(report.events, [{ port: 'inspect', args: { title: '차량 A' } }])
  assert.equal(report.requests, 0)
  assert.equal(await call('close'), 0)
  assert.deepEqual(errors, [])
  const summary = { browser: browser.version(), meter: [75, 40], ...report }
  writeFileSync(out + '/provider.json', JSON.stringify(summary, null, 2))
  console.log(summary)
} finally {
  await browser.close()
}
