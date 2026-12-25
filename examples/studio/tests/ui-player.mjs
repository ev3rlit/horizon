import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { browserTest } from './browser.mjs'
import { parseWorld, defineWorld } from '../../../packages/engine/src/world.ts'
import { evaluate } from '../../../packages/engine/src/time.ts'
import {
  atomic,
  bind,
  component,
  cue,
  entity,
  event,
  game,
  increment,
  ref,
  reject,
  seconds,
  sequence,
  when,
} from '../../../packages/engine/src/composition/index.ts'
import { checkPlayerModules } from './player-modules.mjs'
import { launch } from '../../../tests/launch.mjs'

const dir = process.env.OUT ?? 'artifacts/engine/hud'
const source = parseWorld(await readFile('examples/studio/worlds/01-boreal.json', 'utf8'))
const replay = JSON.parse(await readFile('works/sunbreak.replay.json', 'utf8'))
const recorded = defineWorld({ ...source, simulation: { ...source.simulation, inputs: replay } })
const interrupted = defineWorld({
  ...source,
  name: 'Harbor Forecast',
  simulation: {
    game: game(
      entity(
        'Harbor',
        component('cover', 0),
        when(event('storm'), atomic(sequence(increment('cover', 0.5), reject('pier.closed')))),
        when(event('report'), increment('cover', 0.125)),
      ),
    ),
    bindings: [bind('environment.clouds', ref('Harbor', 'cover'))],
    inputs: [0, 1].flatMap((t) => [cue(seconds(t), 'storm'), cue(seconds(t), 'report')]),
  },
})
const reports = []
await mkdir(dir, { recursive: true })

async function probe(page, name, world, visit) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (message) => {
    if (message.type() === 'error' || /GPUValidationError|GL_INVALID/.test(message.text()))
      errors.push(message.text().slice(0, 512))
  })
  await visit()
  const button = page.locator('[data-widget="weather-toggle"]')
  const bar = page.locator('[data-widget="cloud-cover"]')
  async function press() {
    const rect = await button.boundingBox()
    assert.ok(rect && rect.height >= 48)
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  }
  async function settle() {
    await page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  }
  async function seek(t) {
    await page.keyboard.press('j')
    const input = page.locator('form input')
    await input.fill(String(24 * t))
    await input.press('Enter')
    await page.locator('form').waitFor({ state: 'hidden' })
    await settle()
  }
  async function read(t, index, expected = evaluate(world, t).environment.clouds) {
    const observed = await bar.evaluate((el) => {
      const surface = document.querySelector('canvas.game-ui')
      const bar = el.getBoundingClientRect()
      const a = surface.getBoundingClientRect()
      const m = surface.width / a.width
      const x = Math.round((bar.x - a.x) * m)
      const y = Math.round((bar.y - a.y + bar.height / 2) * m)
      const w = Math.round(bar.width * m)
      const row = surface.getContext('2d').getImageData(x, y, w, 1).data
      let pixels = 0
      for (let i = 0; i < w; i++) if (row[4 * i + 1] > 190 && row[4 * i + 2] > 180) pixels++
      return {
        ratio: Number(el.getAttribute('aria-valuenow')),
        pixels,
        width: w,
        x: bar.x,
        y: bar.y,
        dpr: m,
      }
    })
    reports.push({ name, t, expected, ...observed })
    assert.equal(observed.ratio, expected)
    assert.ok(Math.abs(observed.pixels - expected * observed.width) <= 2, JSON.stringify(observed))
    await page.screenshot({ path: dir + '/' + name + '-' + index + '.png' })
  }
  try {
    await button.waitFor({ state: 'attached', timeout: 90000 })
    if (process.env.ASAR) {
      const scripts = await checkPlayerModules(page, true)
      await writeFile(dir + '/modules.json', JSON.stringify(scripts, null, 2))
    }
    await page.keyboard.press('h')
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
    assert.equal(await bar.count(), 0)
    await press()
    assert.equal(await button.getAttribute('aria-expanded'), 'true')
    await read(0, 'open')
    for (const [i, t] of [2, 5, 0, 5, 8].entries()) {
      await seek(t)
      await read(t, 'frame-' + i)
    }
    await page.keyboard.press('Space')
    assert.equal(await bar.count(), 0)
    await page.keyboard.press('Enter')
    assert.equal(await bar.count(), 1)
    await settle()
    await read(8, 'paused')
    if (name === 'sunbreak') {
      await page.setViewportSize({ width: 480, height: 660 })
      await settle()
      await read(8, 'compact')
      await page.setViewportSize({ width: 1280, height: 800 })
      await settle()
      await page
        .locator('#open')
        .setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') })
      await page.locator('#error').waitFor({ state: 'visible' })
      assert.equal(await bar.count(), 1)
      await page.keyboard.press('Escape')
    }
    await page.keyboard.press('n')
    await page.waitForFunction(() => document.title.includes('Solace'), undefined, { timeout: 90000 })
    assert.equal(await bar.count(), 0)
    assert.equal(await button.count(), 1)
    await press()
    assert.equal(await bar.count(), 1)
    await page.keyboard.press('Shift+n')
    await page.waitForFunction(() => document.title.includes('Boreal'), undefined, { timeout: 90000 })
    assert.equal(await bar.count(), 0)
    assert.equal(await page.locator('canvas.game-ui').count(), 1)
    if (name !== 'baseline') {
      await page.locator('#open').setInputFiles({
        name: 'harbor.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(interrupted)),
      })
      await page.waitForFunction(() => document.title.includes('Harbor Forecast'), undefined, {
        timeout: 90000,
      })
      await settle()
      await press()
      // Compute expected cover directly, independently of the timeline.
      for (const [i, time] of [0, 1, 0, 1].entries()) {
        await seek(time)
        await read(time, 'denied-' + i, source.environment.clouds + 0.125 * (time + 1))
      }
      assert.equal(await page.locator('#error').isVisible(), false)
    }
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(await button.count(), 0)
    assert.equal(await page.locator('canvas.game-ui').count(), 0)
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(errors, await page.locator('#error').textContent(), reports.at(-1))
    await page.screenshot({ path: dir + '/' + name + '-failure.png' })
    throw error
  }
}
if (process.env.ASAR) {
  const app = await launch([
    process.env.ASAR,
    '--player',
    '--paused',
    '--world=01-boreal.json',
    '--ui=weather',
    '--replay=sunbreak',
  ])
  try {
    await probe(await app.firstWindow(), 'desktop', recorded, async () => {})
  } finally {
    await app.close()
  }
} else
  await browserTest(async (browser, url) => {
    for (const [name, world] of [
      ['baseline', source],
      ['sunbreak', recorded],
    ]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      try {
        await probe(page, name, world, () =>
          page.goto(
            url +
              '/examples/studio/player.html?world=01-boreal.json&paused=1&ui=weather' +
              (name === 'sunbreak' ? '&replay=sunbreak' : '') +
              (process.env.GL ? '&gl' : ''),
          ),
        )
      } finally {
        await page.close()
      }
    }
    const ratio = (name, t) => reports.find((f) => f.t === t && f.name === name).ratio
    assert.notEqual(ratio('baseline', 5), ratio('sunbreak', 5))
    assert.equal(ratio('baseline', 8), ratio('sunbreak', 8))
  })
await writeFile(dir + '/measurements.json', JSON.stringify(reports, null, 2))
console.log('PASS Player HUD', reports.length, 'frame and pixel comparisons')
