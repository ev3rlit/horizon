import { chromium } from 'playwright'
import { withGpuLock } from '../../../../../packages/rendering/tools/gpu-guard'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const root = resolve(process.argv[2], 'inspection')
await withGpuLock(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const viewport = { width: 1440, height: 928 }
    const page = await browser.newPage({ viewport, locale: 'ko-KR' })
    const failures: string[] = []
    page.on('pageerror', (err) => failures.push(err.message))
    page.on('request', (req) => {
      if (!req.url().startsWith('file:')) failures.push(req.url())
    })
    await page.goto(pathToFileURL(join(root, 'index.html')).href)
    const column = page.locator('figure canvas')
    const ready = async (count = 3) => {
      await page.locator('figure:last-child canvas:visible').waitFor()
      assert.equal(await page.locator('figure canvas:visible').count(), count)
    }
    await ready()
    const count = () => page.locator('#list a').count()
    assert.equal(await count(), 903)
    assert.equal(await page.locator('h1').textContent(), 'Bark Willow 02')
    await page.screenshot({ path: join(root, 'bark.png') })
    const signature = () =>
      Promise.all([0, 1, 2].map(async (i) => (await column.nth(i).screenshot()).toString('base64')))
    const a = await signature()
    assert.equal(new Set(a).size, 3)
    await page.click('[data-shape="3"]')
    const b = await signature()
    assert.ok(b.every((x, i) => x !== a[i]))
    await page.click('[data-light="2"]')
    const c = await signature()
    assert.ok(c.every((x, i) => x !== b[i]))
    await page.screenshot({ path: join(root, 'sphere.png') })
    await page.selectOption('#mode', 'normal')
    const normal = await signature()
    assert.ok(normal.every((x, i) => x !== c[i]))
    await page.fill('#search', 'cobblestone 01')
    await page.fill('#search', 'cobblestone_01')
    await ready()
    assert.equal(await page.locator('h1').textContent(), 'Cobblestone 01')
    await page.selectOption('#mode', 'ao')
    await ready(2)
    assert.equal(await page.locator('figure:first-child em').textContent(), '원본 근거 부족')
    await page.fill('#search', 'no_such_material')
    assert.equal(await count(), 0)
    assert.ok(await page.locator('#empty').isVisible())
    await page.fill('#search', '')
    await page.selectOption('#mode', 'lit')
    const sets: Record<string, number> = {
      regressed: 8,
      fail: 558,
      pass: 301,
      incomplete: 44,
      feature: 418,
      fixed: 61,
      without: 105,
      X: 25,
    }
    for (const [key, total] of Object.entries(sets)) {
      await page.selectOption('#filter', key)
      assert.equal(await count(), total, key)
    }
    await ready(2)
    assert.ok(!(await page.locator('#source').isVisible()))
    await page.selectOption('#filter', 'all')
    await page.fill('#search', 'moon track 02')
    await ready()
    assert.equal(await count(), 1)
    await page.click('[data-shape="0"]')
    await page.screenshot({ path: join(root, 'moon.png') })
    await page.fill('#search', '')
    await page.locator('h1').click()
    const old = page.url()
    await page.keyboard.press('ArrowRight')
    assert.notEqual(page.url(), old)
    await page.keyboard.press('ArrowLeft')
    assert.equal(page.url(), old)
    await ready()
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 850 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        String(width),
      )
      if (width === 390) await page.screenshot({ path: join(root, 'phone.png'), fullPage: true })
    }
    await page.setViewportSize(viewport)
    await page.goto(pathToFileURL(join(root, 'index.html')).href + '?resolution=native#bark_willow_02')
    await page.locator('#native:visible').waitFor()
    for (const [id, height] of [
      ['bark_willow_02', 1024],
      ['moon_track_02', 1766],
      ['concrete_debris', 1024],
      ['aerial_rocks_02', 1024],
    ] as const) {
      await page.selectOption('#subject', id)
      const images = page.locator('#native img')
      await images.evaluateAll(async (elements) =>
        Promise.all(elements.map((element) => (element as HTMLImageElement).decode())),
      )
      const sizes = await images.evaluateAll((es) =>
        es.map((e) => [(e as HTMLImageElement).naturalWidth, (e as HTMLImageElement).naturalHeight]),
      )
      assert.deepEqual(sizes, Array(3).fill([1024, height]))
      if (id === 'bark_willow_02') {
        await page.screenshot({ path: join(root, 'native.png') })
        await page.click('[data-zoom="1"]')
        const tile = page.locator('#registered .nativeTile').first()
        await tile.hover({ position: { x: 60, y: 70 } })
        const offsets = await images.evaluateAll((es) =>
          es.map((e) => parseFloat((e as HTMLElement).style.left)),
        )
        assert.ok(offsets.every((x) => x < 0 && Math.abs(x - offsets[0]) < 2))
        await page.screenshot({ path: join(root, 'native-zoom.png') })
        await page.click('[data-zoom="0"]')
      }
    }
    assert.match(await page.innerText('#observed'), /보류/)
    await page.click('#closeNative')
    assert.deepEqual(failures, [])
    const report = {
      browser: browser.version(),
      cards: await count(),
      native: await page.locator('#subject option').count(),
      cpuChecks: 4,
      sets,
      offline: true,
      panels: 3,
      states: [
        'plane',
        'sphere',
        'directional',
        'studio',
        'normal',
        'missing AO',
        'no independent reference',
      ],
      widths: [1440, 820, 390],
      failures,
    }
    writeFileSync(new URL('inspection.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
    console.log(JSON.stringify(report))
  } finally {
    await browser.close()
  }
})
