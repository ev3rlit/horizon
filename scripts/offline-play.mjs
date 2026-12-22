// Drive the distribution, without loading game modules or changing the world.
// Only the animation frame clock is virtual in accelerated journeys. All inputs
// go through Chromium and all decisions are made from the visible interface.
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

function observe(controlled) {
  // Track only real context requests. Never create a probe context on a
  // game's canvas, or retain an offscreen canvas across a restart.
  const contexts = new WeakMap()
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, ...options) {
    const context = getContext.call(this, type, ...options)
    if (context) contexts.set(this, { type, context })
    return context
  }
  const audio = { started: 0, live: 0, peak: 0 }
  for (const type of [OscillatorNode, AudioBufferSourceNode]) {
    const start = type.prototype.start
    type.prototype.start = function (...args) {
      start.apply(this, args)
      audio.started++
      audio.live++
      audio.peak = Math.max(audio.live, audio.peak)
      this.addEventListener('ended', () => audio.live--, { once: true })
    }
  }
  const state = { audio, frames: 0, now: 0 }
  Object.defineProperty(state, 'surfaces', {
    value: () =>
      [...document.querySelectorAll('canvas')].flatMap((canvas) => {
        const current = contexts.get(canvas)
        if (!current) return []
        const { type, context } = current
        const box = canvas.getBoundingClientRect()
        const ext = context.getExtension?.('WEBGL_debug_renderer_info')
        return [
          {
            canvas: canvas.id || 'canvas',
            type,
            renderer: context.constructor.name,
            pixels: [canvas.width, canvas.height],
            css: [box.width, box.height],
            attributes: context.getContextAttributes?.(),
            ...(ext && { adapter: context.getParameter(ext.UNMASKED_RENDERER_WEBGL) }),
          },
        ]
      }),
  })
  window.playback = state
  if (!controlled) return
  const pending = new Map()
  let id = 0
  window.requestAnimationFrame = (fn) => {
    pending.set(++id, fn)
    return id
  }
  window.cancelAnimationFrame = (id) => pending.delete(id)
  state.step = (ms) => {
    state.now = (state.now || performance.now()) + ms
    state.frames++
    for (const [number, fn] of [...pending]) {
      if (pending.delete(number)) fn(state.now)
    }
  }
}

async function browserGraphics(context) {
  const browser = context.browser()
  if (!browser) return null
  const system = await browser.newBrowserCDPSession()
  try {
    const { gpu } = await system.send('SystemInfo.getInfo')
    return {
      renderer: gpu.auxAttributes?.glRenderer,
      canvas2d: gpu.featureStatus?.['2d_canvas'],
      rasterization: gpu.featureStatus?.rasterization,
    }
  } finally {
    await system.detach()
  }
}
export async function offline(game, options = {}) {
  const root = fileURLToPath(new URL('../artifacts/', import.meta.url))
  const source = resolve(process.env.GAME_HTML || join(root, game.toLowerCase(), game + '.html'))
  const target = pathToFileURL(source).href
  const output = resolve(
    process.env.GAME_OUTPUT || join(root, game.toLowerCase() + '-runs', String(Date.now())),
  )
  await mkdir(output, { recursive: true })
  const profile = await mkdtemp(join(tmpdir(), 'everlight-play-'))
  await chmod(profile, 0o700)
  const errors = [],
    journal = []
  let context, page, cdp
  let controlled = options.controlled ?? true
  const viewport = options.viewport ?? { width: 1280, height: 800 }
  const log = (data) => journal.push(data)
  const session = {
    get page() {
      return page
    },
    get context() {
      return context
    },
    get cdp() {
      return cdp
    },
    output,
    log,
    journal,
    errors,
    async open(overrides = {}) {
      controlled = overrides.controlled ?? options.controlled ?? true
      if (context) await context.close()
      context = await chromium.launchPersistentContext(profile, {
        channel: process.env.CHROMIUM_PATH ? undefined : 'chrome',
        executablePath: process.env.CHROMIUM_PATH,
        chromiumSandbox: true,
        viewport: overrides.viewport ?? viewport,
        reducedMotion: overrides.reducedMotion || options.reducedMotion || 'no-preference',
        hasTouch: overrides.hasTouch ?? options.hasTouch ?? false,
        serviceWorkers: 'block',
        offline: true,
      })
      await context.addInitScript(observe, controlled)
      const init = overrides.init || options.init
      if (init) await context.addInitScript(init, !!overrides.record)
      page = context.pages()[0] || (await context.newPage())
      page.setDefaultTimeout(15000)
      cdp = await context.newCDPSession(page)
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      page.on('pageerror', (e) => errors.push(String(e.stack || e)))
      page.on('request', (r) => {
        if (r.url() !== target && !/^(data|blob):/.test(r.url()))
          errors.push('external request ' + r.url())
      })
      page.on('requestfailed', (r) => errors.push('failed ' + r.url().slice(0, 160)))
      await page.goto(target, { waitUntil: 'load' })
      await page.evaluate(() => document.fonts.ready.then(() => true))
      if (controlled) await session.advance(0)
      const machine = await page.evaluate(() => ({
        browser: navigator.userAgent,
        width: innerWidth,
        height: innerHeight,
        dpr: devicePixelRatio,
      }))
      machine.graphics = await browserGraphics(context)
      machine.surfaces = await session.surfaces()
      log({ open: machine, controlled })
      assert.deepEqual(errors, [])
    },
    async surfaces() {
      return page.evaluate(() => window.playback.surfaces())
    },
    async advance(ms = 100, count = 1) {
      await page.evaluate(
        ([ms, count]) => {
          for (let i = 0; i < count; i++) window.playback.step(ms)
        },
        [ms, count],
      )
      log({ advance: ms, count })
    },
    async press(key) {
      await page.keyboard.press(key)
      log({ key })
    },
    async click(selector, touch = false) {
      const at = await page.locator(selector).evaluate((el) => {
        if (el.matches(':disabled, [inert]'))
          throw Error('Disabled control ' + el.outerHTML.slice(0, 200))
        const rect = el.getBoundingClientRect()
        const x = rect.x + rect.width / 2,
          y = rect.y + rect.height / 2
        if (!el.contains(document.elementFromPoint(x, y)))
          throw Error('Covered control ' + el.outerHTML.slice(0, 200))
        return [x, y]
      })
      if (touch) await page.touchscreen.tap(...at)
      else await page.mouse.click(...at)
      log({ click: selector, at, touch })
    },
    async capture(name) {
      await page.screenshot({ path: join(output, name + '.png'), timeout: 10000 })
      log({
        capture: name,
        surfaces: await session.surfaces(),
        playback: await page.evaluate(() => ({ ...window.playback, step: undefined })),
      })
    },
    async layout(name, selector = 'button') {
      const result = await page.evaluate((query) => {
        const doc = document.documentElement
        const blocked = [...(document.querySelector('dialog[open]') ?? document).querySelectorAll(query)]
          .filter((el) => {
            const { x, y, width, height } = el.getBoundingClientRect()
            return (
              width > 0 &&
              height > 0 &&
              (el.scrollWidth > el.clientWidth + 1 ||
                !el.contains(document.elementFromPoint(x + width / 2, y + height / 2)))
            )
          })
          .map((el) => el.id || el.textContent.trim())
        return {
          overflowX: doc.scrollWidth - innerWidth,
          overflowY: doc.scrollHeight - innerHeight,
          blocked,
        }
      }, selector)
      log({ layout: name, ...result })
      await session.capture(name)
      assert.deepEqual(result, { overflowX: 0, overflowY: 0, blocked: [] }, name)
    },
    async resources() {
      await page.waitForFunction(() => !window.playback.audio.live, null, {
        polling: 25,
        timeout: 5000,
      })
      // Let queued 'ended' handlers and DOM detachments settle before GC.
      await page.waitForTimeout(120)
      await cdp.send('HeapProfiler.collectGarbage')
      const { usedSize, embedderHeapUsedSize, backingStorageSize } =
        await cdp.send('Runtime.getHeapUsage')
      const counters = await cdp.send('Memory.getDOMCounters')
      const audio = await page.evaluate(() => window.playback.audio)
      const resources = { usedSize, embedderHeapUsedSize, backingStorageSize, ...counters, audio }
      log({ resources })
      return resources
    },
    async close() {
      try {
        await context?.close()
        await writeFile(join(output, 'inputs.json'), JSON.stringify({ game, errors, journal }, null, 2))
        assert.deepEqual(errors, [])
      } finally {
        await rm(profile, { recursive: true, force: true })
      }
    },
  }
  return session
}
