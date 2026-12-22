// Native browser clocks, reload events and touch inputs. No CDP clock or
// game adapter here: pagehide and visibilitychange differ across engines.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'

const root = fileURLToPath(new URL('../../artifacts/', import.meta.url))
const url = pathToFileURL(resolve(process.env.GAME_HTML || join(root, 'mossmarch/Mossmarch.html'))).href
const dir = resolve(process.env.GAME_OUTPUT || join(root, 'mossmarch-runs', String(Date.now())))
await mkdir(dir, { recursive: true })
const names = process.argv.slice(2)
for (const label of names.length ? names : ['chromium']) {
  const engine = [chromium, firefox, webkit].find((e) => e.name() === label)
  assert.ok(engine, 'Expected chromium, firefox or webkit')
  const browser = await engine.launch(
    engine === chromium
      ? {
          channel:
            process.env.CHROMIUM_PATH || existsSync(engine.executablePath()) ? undefined : 'chrome',
          executablePath: process.env.CHROMIUM_PATH,
          chromiumSandbox: true,
        }
      : {},
  )
  const errors = [],
    inputs = []
  try {
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: engine !== firefox,
      deviceScaleFactor: 3,
      offline: true,
      serviceWorkers: 'block',
    })
    page.on('pageerror', (e) => errors.push(String(e.stack || e)))
    page.on('request', (r) => {
      if (r.url() !== url && !/^(data|blob):/.test(r.url())) errors.push(r.url().slice(0, 120))
    })
    const ready = () => page.waitForSelector('#game:not([inert])', { state: 'attached' })
    const tap = async (id) => {
      await page.locator('#' + id).tap()
      inputs.push({ tap: id })
    }
    const read = (id) => page.locator('#' + id).innerText()
    const shot = async (name) => {
      const bounds = await page.evaluate(() => {
        const ids = ['#left', '#right', '#rally', '#guard', '#archer', '#mage', '#bear']
        return ids.filter((id) => {
          const el = document.querySelector(id),
            box = el.getBoundingClientRect()
          return (
            box.left < 0 ||
            box.top < 0 ||
            box.bottom > innerHeight + 1 ||
            box.right > innerWidth + 1 ||
            !el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
          )
        })
      })
      assert.deepEqual(bounds, [])
      await page.screenshot({ path: join(dir, label + '-' + name + '.png'), scale: 'css' })
    }
    async function reopen() {
      await page.reload()
      inputs.push({ reload: true })
      await ready()
      await tap('continue')
      await tap('pause')
    }
    await page.goto(url)
    await ready()
    await page.evaluate(() => document.fonts.ready)
    await shot('ready')
    await tap('right')
    await tap('guard')
    await page.waitForFunction(
      () => document.querySelector('#bear').getAttribute('aria-disabled') === 'false',
    )
    await tap('bear')
    await page.setViewportSize({ width: 393, height: 712 })
    await shot('battle')
    await tap('pause')
    const size = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
    assert.deepEqual(size, [393, 712, 3])
    await tap('save')
    assert.match(await read('feedback'), /저장했어요/)
    const status = () => Promise.all(['count', 'gold', 'blue', 'red'].map(read))
    const saved = await status()
    await reopen()
    assert.deepEqual(await status(), saved)
    await tap('retry')
    await tap('mage')
    await tap('rally')
    await shot('signal')
    // No save button on this branch. Leaving an active page must pause
    // and save once, even when WebKit dispatches visibilitychange last.
    await reopen()
    assert.equal(await page.locator('#left').getAttribute('aria-pressed'), 'true')
    assert.ok(parseInt(await read('rest')) > 0)
    await tap('retry')
    await shot('retry')
    assert.deepEqual(errors, [])
    console.log(label, browser.version(), size, 'manual save and interrupted battle passed')
  } finally {
    await browser.close()
    await writeFile(
      join(dir, label + '.json'),
      JSON.stringify({ label, version: browser.version(), inputs, errors }, null, 2),
    )
    assert.deepEqual(errors, [])
  }
}
