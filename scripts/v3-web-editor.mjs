import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
const out = 'artifacts/semantic-spatial-interface/v3/web'
mkdirSync(out, { recursive: true })
const buildResult = await build({
  entryPoints: ['packages/editor/tests/widget-fixture.tsx'],
  bundle: true,
  write: false,
  outdir: 'dist',
  platform: 'browser',
  jsx: 'automatic',
  tsconfig: 'tsconfig.json',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const js = buildResult.outputFiles.find((f) => f.path.endsWith('.js')).text
const css = buildResult.outputFiles.find((f) => f.path.endsWith('.css')).text
const browser = await chromium.launch({
  headless: true,
  channel: process.env.CHROME_CHANNEL || 'chrome',
})
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } })
  const failures = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    failures.push(e.message)
  })
  page.setDefaultTimeout(4500)
  await page.route('http://localhost/editor', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:0}#app{height:100vh}</style><div id="app"></div></html>',
    }),
  )
  await page.goto('http://localhost/editor')
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: js })
  const field = page.getByLabel('동작 이름')
  const meter = page.getByRole('meter')
  const action = (name) => page.getByRole('button', { name, exact: true })
  await field.waitFor()
  assert.equal(await field.inputValue(), '상세')
  assert.equal(await meter.getAttribute('value'), '75')
  await page.evaluate(() => window.widgetFixture.change())
  await page.locator('meter[value="40"]').waitFor()
  await field.fill('검사')
  await action('적용').click()
  await action('검사').click()
  await page.locator('output').waitFor()
  assert.match(await page.locator('output').textContent(), /inspect/)
  await action('실행 취소').click()
  await action('상세').waitFor()
  await action('다시 실행').click()
  await action('검사').waitFor()
  const snap = await page.evaluate(() => window.widgetFixture.save())
  assert.ok(!JSON.stringify(snap).includes('차량 A'))
  await page.evaluate((data) => window.widgetFixture.restore(data), snap)
  await action('검사').waitFor()
  await page.locator('meter[value="50"]').waitFor()
  assert.equal(await page.locator('output').count(), 0)
  await page.screenshot({ path: out + '/editor.png' })
  assert.equal(await page.evaluate(() => window.widgetFixture.dispose()), 0)
  assert.deepEqual(failures, [])
  const result = { browser: browser.version(), meter: [75, 40, 50], restored: '검사', subscriptions: 0 }
  writeFileSync(out + '/editor.json', JSON.stringify(result, null, 2))
  console.log(result)
} finally {
  await browser.close()
}
