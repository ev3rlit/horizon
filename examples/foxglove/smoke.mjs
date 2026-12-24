import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { createServer } from 'vite'
import { PNG } from 'pngjs'
import { join, resolve } from 'node:path'
import { mkdir, readFile } from 'node:fs/promises'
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
 window.testFrame = (n) => {
   const run=createRun()
   for(let i=0;i<n;i++){
     run.effects.length=0
     step(run,{x:Math.cos(i/111),z:Math.sin(i/111),dash:false})
     while(run.mode==='choose')choose(run,run.choices[0])
   }
   v.draw(run,n/60,run.effects)
 }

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
  for (const [frame, width, height] of [
    [0, 1280, 800],
    [1441, 1280, 800],
    [2345, 390, 844],
    [4632, 1480, 480],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate((n) => {
      dispatchEvent(new Event('resize'))
      window.testFrame(n)
    }, frame)
    await capture('frame-' + frame)
  }
  if (process.env.FOXGLOVE_BASELINE) {
    for (const name of ['boss', 'frame-0', 'frame-1441', 'frame-2345', 'frame-4632']) {
      const decode = async (dir) => PNG.sync.read(await readFile(join(dir, name + '.png')))
      const a = await decode(process.env.FOXGLOVE_BASELINE),
        b = await decode(out)
      assert.deepEqual([a.width, a.height], [b.width, b.height], name)
      let changed = 0
      for (let i = 0; i < a.data.length; i += 4)
        if (a.data.readUInt32LE(i) !== b.data.readUInt32LE(i)) changed++
      assert.equal(changed, 0, name + ' differs from the reference')
      console.log(name, a.width, a.height, changed, 'pixels changed')
    }
  }
  const colors = await page.evaluate(async () => (await import('/shader-probe.ts')).shaderProbe())
  assert.deepEqual(colors, [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [255, 0, 0, 255],
  ])
  console.log('custom GLSL pixels verified', colors)
  const failure = await page.evaluate(async () => {
    const { shaderProbe } = await import('/shader-probe.ts')
    try {
      shaderProbe(true)
    } catch (error) {
      return error.data
    }
  })
  assert.equal(failure?.code, 'scene.shaderCompile')
  assert.deepEqual(failure.path, ['parts', 2])
  assert.ok(failure.message.length > 0)
  assert.deepEqual(errors, [])
  console.log('desktop and portrait gameplay checks passed', out)
} finally {
  await browser?.close()
  await server.close()
  if (errors.length) console.log(errors)
}
