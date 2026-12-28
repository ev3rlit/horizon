// Local review of captured frames. Pass --replay after timing runs to open
// each peak link against the production build with no development server.
import { strict as assert } from 'node:assert'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { startBrowser, renderPage, output } from './test-browser.mjs'

const browser = await startBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1120 } })
  const faults = []
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('requestfailed', (r) => faults.push(r.url()))
  await page.goto(pathToFileURL(join(output, 'review.html')).href)
  const cameras = await page.locator('#views button').count()
  assert.ok(cameras === 8 || cameras === 9)
  const waitForPhotos = () =>
    page.evaluate(async () => {
      await Promise.all(Array.from(document.images).map((im) => im.decode()))
      return [...document.images].every((im) => im.complete && im.naturalWidth > 0)
    })
  assert.ok(await waitForPhotos())
  await page.screenshot({ path: join(output, 'report-desktop.png'), fullPage: true })
  if (await page.locator('#comparePhoto').isVisible()) {
    await page.locator('#comparePhoto').click()
    assert.ok(await page.locator('#reference').isVisible())
    assert.ok(!(await page.locator('#map').isVisible()))
    assert.equal(await page.locator('#split').inputValue(), '50')
    await page.locator('#plate').screenshot({ path: join(output, 'report-reference.png') })
    // Use the actual image colour profiles as decoded by the browser. Sample
    // two normalised regions in the original pictures, without the slider UI.
    // Local file URLs have opaque origins. Send the two known byte sequences
    // to the decoder without granting the page access to any other files.
    const comparison = await page.evaluate(
      async ([frame, photo]) => {
        async function sample(source) {
          const img = new Image()
          img.src = source
          await img.decode()
          const canvas = document.createElement('canvas')
          const w = (canvas.width = img.naturalWidth),
            h = (canvas.height = img.naturalHeight)
          const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
          ctx.drawImage(img, 0, 0)
          const pixels = ctx.getImageData(0, 0, w, h).data
          function region(left, top, right, bottom) {
            const totals = [0, 0, 0]
            let n = 0
            for (let y = Math.floor(top * h); y < Math.floor(bottom * h); y++)
              for (let x = Math.floor(left * w); x < Math.floor(right * w); x++) {
                const offset = 4 * (w * y + x)
                for (let channel = 0; channel < 3; channel++) totals[channel] += pixels[offset + channel]
                n++
              }
            return {
              bounds: [left, top, right, bottom],
              pixels: n,
              rgb: totals.map((c) => +(c / n).toFixed(2)),
            }
          }
          return {
            size: [w, h],
            sky: region(0.2, 0.1, 0.8, 0.22),
            grass: region(0.12, 0.78, 0.88, 0.96),
          }
        }
        return { render: await sample(frame), reference: await sample(photo) }
      },
      [
        'data:image/jpeg;base64,' + readFileSync(join(output, 'webgpu-1080-1.jpg')).toString('base64'),
        'data:image/png;base64,' + readFileSync(join(output, 'reference.png')).toString('base64'),
      ],
    )
    writeFileSync(join(output, 'reference-colors.json'), JSON.stringify(comparison, null, 2) + '\n')
    await page.locator('[data-pos="50"]').click()
    assert.ok(await page.locator('#map').isVisible())
    assert.ok(!(await page.locator('#reference').isVisible()))
  }
  for (const api of ['webgpu', 'webgl2'])
    for (const h of ['1080', '2160']) {
      // Each selection swaps the full thumbnail strip. Let this load finish
      // so the next selection cannot cancel an in-flight local file read.
      await page.selectOption('#api', api)
      assert.ok(await waitForPhotos())
      await page.selectOption('#height', h)
      assert.ok(await waitForPhotos())
      for (const [i, run] of ['soak', 'soak-repeat'].entries()) {
        const sample = join(output, run + '-' + api + '-' + h + '.json.gz')
        const {
          runs: [{ rows }],
        } = JSON.parse(gunzipSync(readFileSync(sample)))
        const worst = rows.reduce((a, b) => (b.ms > a.ms ? b : a))
        const bin = Math.floor((worst.now - rows[0].now) / 1000)
        await page.selectOption('#runNumber', String(i))
        await page.locator('#peak').click()
        assert.equal(+(await page.locator('#chart').getAttribute('aria-valuenow')), bin)
        const link = new URL(await page.locator('#atTime').getAttribute('href'))
        assert.equal(link.searchParams.get('api'), api)
        assert.equal(link.searchParams.get('h'), h)
        assert.equal(link.searchParams.get('view'), '6')
        assert.equal(link.searchParams.get('paused'), '1')
        assert.equal(+link.searchParams.get('time'), worst.time)
        assert.equal(link.pathname, '/rendering/meadow/')
        if (process.argv.includes('--replay')) {
          const route = link.pathname.slice('/rendering/'.length) + link.search
          const demo = await renderPage(browser, api, +h, '', route)
          await demo.page.waitForFunction(() => document.body.dataset.settled === '1')
          await demo.check()
          const actual = await demo.page.evaluate(() => window.framesForTest.at(-1))
          assert.ok(actual.paused && actual.wind && actual.view === 6)
          assert.deepEqual(actual.pose, worst.pose)
          assert.equal(actual.time, worst.time)
          assert.equal(actual.candidates, worst.candidates)
          await demo.page.close()
          console.log(
            'Replayed',
            run,
            api,
            h,
            worst.time,
            's,',
            worst.ms,
            'ms,',
            worst.candidates,
            'candidates',
          )
        }
        if (api === 'webgpu' && h === '2160' && !i)
          await page.screenshot({ path: join(output, 'report-peak.png'), fullPage: true })
      }
      for (let k = 0; k < cameras; k++) {
        await page.locator('#views button').nth(k).click()
        assert.ok(await waitForPhotos())
        assert.equal(await page.locator('#photo').evaluate((img) => img.naturalHeight), +h)
        assert.equal(await page.locator('#map').evaluate((img) => img.naturalHeight), +h)
        assert.equal(await page.locator('#legend i').count(), 14)
        const url = new URL(await page.locator('#launch').getAttribute('href'))
        assert.equal(url.searchParams.get('h'), h)
        assert.equal(url.searchParams.get('api'), api)
        assert.equal(url.searchParams.get('view'), String(k + 1))
      }
    }
  await page.selectOption('#region', 'pixels')
  assert.match(await page.locator('#cover').innerText(), /8,294,400/)
  await page.locator('#chart').press('End')
  assert.match(await page.locator('#point').innerText(), /74–75/)
  await page.locator('[data-pos="50"]').click()
  assert.equal(await page.locator('#split').inputValue(), '50')
  for (const width of [1200, 990, 800, 430, 360]) {
    await page.setViewportSize({ width, height: 860 })
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'overflow ' + width)
  }
  // Paint the entire narrow layout at once. Native fullPage stitching can
  // repeat a compositor tile when the active tab changes between captures.
  await page.bringToFront()
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: 360, height })
  await page.evaluate(async () => {
    window.scrollTo(0, 0)
    await document.fonts.ready
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  assert.ok(
    await page.evaluate(
      () => document.querySelector('footer').getBoundingClientRect().bottom <= innerHeight,
    ),
  )
  await page.screenshot({ path: join(output, 'report-mobile.png') })
  assert.deepEqual(faults, [])
  console.log(
    'Checked ' +
      4 * cameras +
      ' image pairs, launch URLs, surface categories, 8 peak positions and narrow layouts.',
  )
} finally {
  await browser.close()
}
