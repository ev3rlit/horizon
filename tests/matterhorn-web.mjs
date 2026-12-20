// Smoke-test the exported static directory, with no Vite dev server or Electron bridge.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'

const server = await preview({
  configFile: false,
  build: { outDir: 'artifacts/matterhorn/web/dist' },
  preview: { host: '127.0.0.1', port: 0 },
})
const url = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    headless: process.env.NATIVE_GPU !== '1',
    chromiumSandbox: true,
  })
  for (const gl of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 675 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (!r.ok()) errors.push(r.status() + ' ' + r.url())
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 400))
    })
    try {
      await page.goto(url + (gl ? '?gl' : ''))
      await page.waitForFunction(
        () => !document.querySelector('#status').textContent.includes('불러오는 중'),
        null,
        { timeout: 90000 },
      )
      assert.equal(await page.locator('#status').textContent(), '')
      const info = page.locator('#info')
      await page.keyboard.press('Space')
      await page.screenshot({ path: 'artifacts/matterhorn/web/' + (gl ? 'gl' : 'gpu') + '.png' })
      await page.keyboard.press('i')
      const before = await info.innerText()
      console.log(before)
      assert.match(before, /걷기/)
      if (gl) assert.match(before, /WebGL 2/)
      else if (process.env.NATIVE_GPU === '1') assert.match(before, /WebGPU/)
      const pos = () => info.innerText().then((t) => t.split(' · ').at(-1).split(', ').map(Number))
      const start = await pos()
      await page.keyboard.down('w')
      await page.waitForTimeout(800)
      await page.keyboard.up('w')
      const end = await pos()
      console.log('W', end)
      assert.ok(Math.hypot(end[0] - start[0], end[2] - start[2]) > 0.1)
      assert.equal(await page.locator('details').getAttribute('open'), null)
      await page.mouse.move(600, 325)
      await page.mouse.down()
      await page.mouse.move(760, 315, { steps: 4 })
      await page.mouse.up()
      await page.keyboard.press('t')
      assert.match(await info.innerText(), /비행/)
      await page.keyboard.press('b')
      assert.match(await page.locator('#status').textContent(), /빙하호 물가/)
      await page.keyboard.press('Home')
      assert.deepEqual(await pos(), start)
      assert.match(await info.innerText(), /걷기/)
      assert.deepEqual(errors, [])
    } finally {
      if (errors.length) console.error(errors)
      await page.close()
    }
  }
} finally {
  await browser?.close()
  await server.close()
}
