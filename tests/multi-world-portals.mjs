import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { onSite } from './multi-world-browser-kit.mjs'

// Measure the near frame and the distant planet independently. A fixed
// picture glued to the arch would slide to the left along with the jamb.
function landmarks({ data, width }) {
  let rim = 0,
    planet = 0
  for (let x = 160; x < 710; x++) {
    const [r, g, b] = data.subarray(4 * (width * 470 + x), 4 * (width * 470 + x) + 3)
    if (!rim && r < 158 && g > 210 && b > 220) rim = x
    const i = 4 * (width * 255 + x)
    if (!planet && x > 530 && data[i] > 219 && data[i + 1] > 225 && data[i + 2] > 240) planet = x
  }
  assert.ok(rim && planet, 'The arch and the planet must both be visible')
  return { rim, planet }
}
function crystalMotion(a, b) {
  let count = 0
  for (let y = 385; y < 515; y++)
    for (let x = 520; x < 650; x++) {
      const i = (y * a.width + x) * 4
      if (
        Math.abs(a.data[i] - b.data[i]) +
          Math.abs(a.data[i + 1] - b.data[i + 1]) +
          Math.abs(a.data[i + 2] - b.data[i + 2]) >
        60
      )
        count++
    }
  return count
}

await onSite('portals', async ({ page: castle, context, click, capture, mark }) => {
  const opened = context.waitForEvent('page')
  await click('#portal-link')
  const page = await opened
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('#view[data-realm="orchard"]').waitFor()
  assert.equal(new URL(page.url()).pathname, '/portals.html')
  let reloads = 0
  page.on('framenavigated', () => reloads++)
  const shot = async (name) => PNG.sync.read(await capture(name, page))
  const clock = () =>
    page.evaluate(() =>
      ['orchard', 'lagoon'].map((id) => Number(document.getElementById(id).dataset.steps)),
    )
  const waitForTicks = async (ticks) =>
    page.waitForFunction((n) => Number(document.querySelector('#lagoon').dataset.steps) >= n, ticks)
  const initial = await shot('01-orchard')
  const start = await clock()
  await waitForTicks(start[1] + 15)
  const pixels = crystalMotion(initial, await shot('02-motion'))
  assert.ok(pixels > 200, 'The crystal beyond the portal should move with the viewer at rest')
  await page.keyboard.down('d')
  await page.waitForFunction(() => parseFloat(document.querySelector('#position').textContent) > 1.08)
  await page.keyboard.up('d')
  const before = landmarks(initial),
    side = landmarks(await shot('03-parallax'))
  assert.ok(
    before.rim - side.rim > 65 && Math.abs(before.planet - side.planet) < 16,
    JSON.stringify({ before, side }),
  )
  await page.keyboard.press('r')
  async function cross(id) {
    await page.keyboard.down('w')
    await page.waitForFunction(
      (realm) =>
        document.querySelector('#view').dataset.realm === realm &&
        parseFloat(document.querySelector('#distance').textContent) > 5.8,
      id,
    )
    await page.keyboard.up('w')
    await page
      .locator('#' + id)
      .filter({ hasText: '1회 방문' })
      .waitFor({ state: 'attached' })
    mark('cross', { id, steps: await clock() })
  }
  await cross('lagoon')
  await shot('04-lagoon')
  await page.keyboard.press('Space')
  await waitForTicks((await clock())[1] + 4)
  await shot('05-looking-back')
  await cross('orchard')
  await click('#info', page)
  await page.locator('#detail').waitFor()
  const roundTrip = await clock()
  assert.ok(roundTrip[0] > start[0] && roundTrip[1] > start[1])
  for (const id of ['orchard', 'lagoon'])
    assert.match(await page.locator('#' + id).textContent(), /· 1회 방문$/)
  await shot('06-clocks')
  await page.keyboard.press('Escape')
  await page.keyboard.press('r')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('07-mobile')
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const pad = await page.locator('#stick').boundingBox()
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: pad.x + pad.width / 2, y: pad.y + 8 }],
  })
  await page.waitForFunction(() => parseFloat(document.querySelector('#distance').textContent) < 6.1)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await click('#pass', page)
  await page.locator('#view[data-realm="lagoon"]').waitFor()
  await page.locator('#pass:enabled').waitFor()
  assert.match(await page.locator('#lagoon').textContent(), /· 2회 방문$/)
  assert.equal(reloads, 0)
  assert.ok(!castle.isClosed())
  return { seeds: { orchard: 231, lagoon: 396 }, pixels, before, side, start, roundTrip, reloads }
})
