// File-only inspection of the portable CPU sheet and optional full GPU sheet.
import { chromium } from 'playwright'
import { withGpuLock } from '../../../../../packages/rendering/tools/gpu-guard'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { hash } from './reference.mjs'

const folder = resolve(process.argv[2], 'inspection')
const portable = process.argv.includes('--portable')
const scales = process.argv.includes('--scales')
assert.ok(!scales || !portable)
const file = portable ? 'comparison.html' : 'index.html'
const stem = portable ? 'portable' : 'registered'
await withGpuLock(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 940 },
      locale: 'ko-KR',
      offline: true,
    })
    const errors: string[] = [],
      paths = new Set<string>()
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.url().startsWith('data:')) return
      paths.add(r.url())
      if (!r.url().startsWith('file:')) errors.push(r.url())
    })
    await page.goto(pathToFileURL(join(folder, file)).href + '?resolution=grid#bark_willow_02')
    const dialog = page.locator('#native')
    const frames = dialog.locator('img')
    const subject = page.locator('#subject')
    const inspect = async (id: string, multiplier = 3) => {
      await subject.selectOption(id)
      await frames.evaluateAll(async (imgs) =>
        Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())),
      )
      const sizes = await frames.evaluateAll((imgs) =>
        imgs.map((el) => {
          const image = el as HTMLImageElement,
            r = image.getBoundingClientRect()
          return [image.naturalWidth, image.naturalHeight, r.height, r.width]
        }),
      )
      assert.equal(sizes.length, 3)
      const [w, h] = sizes[0]
      assert.ok(w >= 500 && h >= 500 * multiplier)
      assert.ok(sizes.every(([x, y, a, b]) => x === w && y === h && Math.abs(x * a - y * b) < y))
      assert.ok((await page.textContent('#nativeTitle'))!.includes(w + ' × ' + h / multiplier))
      assert.equal(await subject.inputValue(), id)
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    }
    await dialog.waitFor()
    assert.equal(await subject.locator('option').count(), portable ? 4 : 878)
    await inspect('bark_willow_02')
    assert.match((await page.textContent('#bandNote'))!, /크기별 분포/)
    if (scales) {
      assert.ok(await page.locator('#scales').isVisible())
      assert.match((await page.textContent('#fine'))!, /34\.8% → 7\.1%/)
    }
    assert.match((await page.textContent('#renderer'))!, portable ? /CPU/ : /WebGPU/)
    await page.screenshot({ path: join(folder, stem + '.png') })
    const captures = []
    for (const key of ['directional', 'hdri', 'diffuse']) {
      await page.click('[data-source="' + key + '"]')
      const bytes = await dialog.locator('.nativeTile').last().screenshot()
      captures.push(hash(bytes))
    }
    assert.equal(new Set(captures).size, 3)
    await page.click('[data-zoom="2"]')
    await dialog
      .locator('.nativeTile')
      .first()
      .hover({ position: { x: 164, y: 112 } })
    const offsets = await frames.evaluateAll((es) => es.map((e) => (e as HTMLElement).style.left))
    assert.ok(
      offsets.every((x) => parseFloat(x) < 0 && Math.abs(parseFloat(x) - parseFloat(offsets[0])) < 3),
    )
    await page.click('[data-zoom="0"]')
    await inspect('moon_track_02')
    await inspect('concrete_debris')
    await inspect('aerial_rocks_02')
    assert.match((await page.textContent('#observed'))!, /보류/)
    if (scales) assert.equal(await page.locator('#levels table').count(), 1)
    if (!portable) {
      await page.selectOption('#method', 'cpu')
      await inspect('bark_willow_02', 1)
      if (scales) assert.ok(await page.locator('#scales').isHidden())
      await page.selectOption('#method', 'gpu')
      await inspect('byzantine_stone_wall')
      await inspect('hessian_230')
      await page.selectOption('#method', 'cpu')
      await inspect('hessian_380')
      assert.equal(await page.textContent('#renderer'), 'CPU')
      await inspect('dirt_aerial_03')
      assert.match(
        (await frames.first().getAttribute('src')) ?? '',
        /^controls\/dirt_aerial_03-original\.webp$/,
      )
      await page.selectOption('#method', 'gpu')
      await inspect('concrete_wall_009')
      await page.click('[data-source="directional"]')
      assert.match((await page.textContent('#bandNote'))!, /70\.63점/)
      assert.match((await page.textContent('#observed'))!, /공간 주파수 57\.4/)
      await page.screenshot({ path: join(folder, 'concrete-wall-009.png') })
      if (scales) {
        const box = page.locator('#scales')
        assert.match((await page.textContent('#fine'))!, /51\.8% → 6\.1%.*61\.8% → 85\.2%/)
        const toggle = box.locator('summary')
        await toggle.click()
        const tables = box.locator('table')
        assert.equal(await tables.count(), 2)
        for (const table of await tables.all()) {
          assert.equal(await table.locator('tbody tr').count(), 7)
          for (let i = 2; i <= 4; i++) {
            const values = (await table.locator('td:nth-child(' + i + ')').allTextContents()).map(
              parseFloat,
            )
            assert.ok(Math.abs(values.reduce((s, n) => s + n, 0) - 100) < 0.36)
          }
        }
        assert.match((await tables.first().textContent())!, /7\.05 mm/)
        await box.screenshot({ path: join(folder, 'scales.png') })
        await toggle.click()
        await inspect('brown_planks_05')
        assert.match((await page.textContent('#fine'))!, /21\.7% → 76\.4%/)
      }
      await inspect('stained_pine')
      await inspect('metal_grate_rusty')
      assert.match((await page.textContent('#observed'))!, /개구부/)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await inspect('bark_willow_02')
    await page.screenshot({ path: join(folder, stem + '-phone.png') })
    if (scales) {
      await page.click('#scales summary')
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(
        await page
          .locator('#levels table')
          .evaluateAll((ts) => ts.every((t) => t.scrollWidth <= t.clientWidth + 1)),
      )
      const bottom = page.locator('#levels tr').last()
      await bottom.scrollIntoViewIfNeeded()
      assert.ok(
        await bottom.evaluate((row) => {
          const rect = row.getBoundingClientRect()
          const clip = row.closest('dialog')!.getBoundingClientRect()
          return rect.top >= clip.top && rect.bottom <= clip.bottom
        }),
      )
      // The chart is taller than one phone screen. Capture the whole scroll
      // surface at the tested width after confirming the final row is reachable.
      await page.setViewportSize({ width: 390, height: 1200 })
      const scale = page.locator('#scales')
      await scale.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await scale.screenshot({ path: join(folder, 'scales-phone.png') })
      await page.setViewportSize({ width: 390, height: 844 })
    }
    await page.click('#closeNative')
    await page.locator('#figures canvas:visible').first().waitFor()
    if (!portable) {
      const stats = JSON.parse(readFileSync(new URL('grid-report.json', import.meta.url), 'utf8'))
      const webgpu = stats.backend.webgpu
      const analysis = JSON.parse(readFileSync(new URL('impact.json', import.meta.url), 'utf8')).all
      for (const [value, expected] of Object.entries({
        fullDown: webgpu.decreased,
        fullFrequency: analysis.failedFrequency,
        fullLuma: analysis.blockers.luminance + analysis.blockers.both,
        fullNormal: analysis.blockers.normal + analysis.blockers.both,
        without: analysis.control128.lowerWithLayout,
        fullFail: webgpu.after.fail,
        fullPass: webgpu.after.pass,
        fullMissing: webgpu.after.incomplete,
        differs: stats.changeFrom128.pass.fail,
      })) {
        await page.selectOption('#filter', value)
        assert.equal(await page.locator('#list a').count(), expected ?? 0)
      }
    }
    assert.deepEqual(errors, [])
    if (portable) assert.equal(paths.size, 1)
    const result = {
      file,
      bytes: readFileSync(join(folder, file)).length,
      sha256: hash(readFileSync(join(folder, file))),
      browser: browser.version(),
      subjects: portable ? 4 : 878,
      lights: captures.length,
      scales,
      widths: [1440, 390],
      networkReads: 0,
      errors,
    }
    writeFileSync(
      new URL(stem + '-browser.json', import.meta.url),
      JSON.stringify(result, null, 2) + '\n',
    )
    console.log(result)
  } finally {
    await browser.close()
  }
})
