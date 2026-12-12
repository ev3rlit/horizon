import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const html = await readFile('artifacts/astra-engine-' + version + '-lab.ko.html', 'utf8')
const browser = await chromium.launch({
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  executablePath: process.env.CHROMIUM_PATH,
})
try {
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 1,
  })
  const errors = []
  const outbound = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (req) => {
    outbound.push(req.url())
  })
  // Supply the packaged bytes directly. This also covers installations where
  // a managed browser blocks navigation to local file URLs.
  await page.setContent(html)
  const content = (id) => page.locator('#' + id).textContent()
  assert.deepEqual(errors, [])
  assert.equal(await content('version'), 'v' + version)
  assert.equal(await content('abs-count'), '7 / 25 위치')
  assert.equal(await content('rel-count'), '25 / 25 위치')
  assert.equal(await page.locator('#gaps tr').count(), 7)
  assert.equal(await page.locator('#motion circle').count(), 50)
  assert.equal(await page.locator('#times circle').count(), 24)
  assert.equal(
    await page
      .locator('.reveal img')
      .evaluateAll((imgs) => imgs.filter((img) => img.naturalWidth > 0).length),
    4,
  )
  await page.selectOption('#variant', 'half')
  assert.match(await content('variant-info'), /960 × 400/)
  await page.fill('#sample', '23')
  assert.match(await content('position'), /#552$/)
  assert.doesNotMatch(await content('frame-value'), /NaN|undefined/)
  await page.screenshot({ path: 'artifacts/lab-desktop.png', fullPage: true })
  await page.selectOption('#world', '01-boreal')
  assert.equal(await page.locator('#variant option').count(), 8)
  assert.equal(await page.inputValue('#variant'), 'half')
  await page.selectOption('#api', 'webgpu')
  assert.equal(await page.inputValue('#variant'), 'base')
  assert.ok(await page.isDisabled('#variant'))
  assert.match(await content('variant-info'), /기준 조건만/)
  assert.match(await content('mirror-value'), /^WebGPU/)
  await page.fill('#movement', '-11')
  assert.equal(await content('distance'), '-11mm')
  await page.selectOption('#offset', '0')
  assert.equal(await content('abs-count'), '25 / 25 위치')
  await page.fill('#split', '65')
  assert.equal(
    await page.locator('#water .reveal').evaluate((el) => el.style.getPropertyValue('--seam')),
    '65%',
  )
  assert.match(await content('jump'), /22\.26px/)
  assert.match(await content('contact-value'), /286개/)
  await page.fill('#ground-split', '16')
  assert.equal(
    await page.locator('#terrain .reveal').evaluate((el) => el.style.getPropertyValue('--seam')),
    '16%',
  )
  assert.equal(await page.inputValue('#split'), '65')
  for (const key of ['lt150', 'lt500', 'gte500', 'all']) {
    await page.selectOption('#band', key)
    assert.match(await content('jump-detail'), /p95 [0-9.]+px/)
  }
  assert.match(await content('jump'), /1\.36px/)
  for (const width of [1280, 1024, 810, 720, 420, 375, 320]) {
    await page.setViewportSize({ width, height: 824 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
      'overflow at ' + width + 'px',
    )
    if (width === 375) await page.screenshot({ path: 'artifacts/lab-small.png', fullPage: true })
  }
  for (const api of ['webgl2', 'webgpu']) {
    await page.selectOption('#api', api)
    for (const world of ['00-rime', '01-boreal']) {
      await page.selectOption('#world', world)
      const variants = await page
        .locator('#variant option')
        .evaluateAll((options) => options.map((v) => v.value))
      for (const variant of variants) {
        if (variants.length > 1) await page.selectOption('#variant', variant)
        const text = await page.locator('body').innerText()
        assert.doesNotMatch(text, /NaN|undefined|Infinity|SCRIPT_HASH|<!--/)
        assert.match(await content('p50'), /ms$/)
      }
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(outbound, [])
  console.log(
    'PASS offline report · 19 profiles · depth, origin, mirror and terrain comparisons · no external requests',
  )
} finally {
  await browser.close()
}
