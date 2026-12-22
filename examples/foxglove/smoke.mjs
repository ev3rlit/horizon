import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { createServer } from 'vite'
import { join, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const out = resolve(
  process.env.GAME_OUTPUT || fileURLToPath(new URL('../../artifacts/foxglove-checks/', import.meta.url)),
)
const html = process.env.GAME_HTML
  ? pathToFileURL(resolve(process.env.GAME_HTML))
  : new URL('../../artifacts/foxglove/Foxglove.html', import.meta.url)
await mkdir(out, { recursive: true })
const server = await createServer({
  cacheDir: 'node_modules/.vite-checks',
  server: { host: '127.0.0.1', port: 5194, hmr: false },
})
await server.listen()
console.log('Serving', server.resolvedUrls.local[0])
const errors = []
let browser
try {
  browser = await chromium.launch({
    channel: process.env.CHROMIUM_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROMIUM_PATH,
    chromiumSandbox: true,
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(45000)
  page.on('pageerror', (err) => errors.push(String(err)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const capture = async (name) => page.screenshot({ path: join(out, name + '.png') })
  await page.goto(html.href)
  await page.locator('#hint').waitFor()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await page.keyboard.press('Enter')
  await page.locator('#map').waitFor()
  console.log('offline build ready')
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('#hint').waitFor()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  console.log(
    'renderer ready',
    await page.evaluate(() => {
      const gl = document.querySelector('canvas').getContext('webgl2')
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    }),
  )
  await capture('forest')
  await page.keyboard.down('KeyD')
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('#hint').hidden)
  await page.keyboard.up('KeyD')
  await page.keyboard.press('Escape')
  await page.locator('#again').waitFor()
  const paused = await page.locator('#timer').textContent()
  await capture('pause')
  assert.equal(await page.locator('#timer').textContent(), paused)
  await page.locator('#again').click()
  await page.locator('#overlay').waitFor({ state: 'hidden' })
  await page.locator('#sound').click()
  assert.equal(await page.locator('#sound').getAttribute('aria-label'), '소리 켜기')
  await page.keyboard.down('KeyW')
  await page.keyboard.down('KeyD')
  await page.locator('.choices button').first().waitFor()
  await page.keyboard.up('KeyW')
  await page.keyboard.up('KeyD')
  await capture('choices')
  const before = await page.locator('.choices b').allTextContents()
  await page.locator('#reroll').click()
  await page.waitForFunction((x) => document.querySelector('.choices b')?.textContent !== x, before[0])
  await page.keyboard.press('Digit1')
  await page.waitForFunction(() => document.querySelector('#level').textContent === 'Lv.2')
  await capture('play')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('#hint').waitFor()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await capture('mobile')
  await page.mouse.move(135, 580)
  await page.mouse.down()
  await page.mouse.move(70, 580)
  await page.waitForFunction(() => !document.querySelector('#map').hidden)
  await page.mouse.up()
  await page.locator('#pause').click()
  await page.locator('#again').waitFor()
  await capture('mobile-pause')
  // Render a late-game snapshot from the same deterministic playthrough used by the unit test.
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.route('**/main.ts*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
 import {createView} from './view.ts'
 import {createRun,choose,step} from './game.ts'
 const s=createRun(),v=createView(document.querySelector('canvas'))
 for(let i=0;i<6300;i++){
   s.effects.length=0
   step(s,{x:Math.cos(i/111),z:Math.sin(i/111),dash:false})
   while(s.mode==='choose')choose(s,s.choices[0])
 }
 if(!s.enemies.some(e=>e.kind==='elder'))throw new Error('No boss at 105 s')
 v.draw(s,105,s.effects)
 document.body.dataset.testScene='boss'
 `,
    }),
  )
  await page.reload()
  await page.locator('[data-test-scene=boss]').waitFor()
  await capture('boss')
  assert.deepEqual(errors, [])
  console.log('desktop and portrait gameplay checks passed', out)
} finally {
  await browser?.close()
  await server.close()
  if (errors.length) console.log(errors)
}
