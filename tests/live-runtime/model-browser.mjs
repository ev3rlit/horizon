import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { withGpuLock } from '../../packages/rendering/tools/gpu-guard.ts'
import { startLiveHost } from '../../scripts/live-host.mjs'
import { connectLive } from '../../scripts/live/client.mjs'
import { readModelProjectSync } from 'everlight-engine/authoring'

export async function withWorkspace(profile, api, test, options = {}) {
  return withGpuLock(async () => {
    const port = Number(process.env.LIVE_TEST_PORT ?? 23743),
      origin = 'http://127.0.0.1:' + port
    const dir = options.dir ?? 'artifacts/live-runtime/' + profile + '-' + api
    await mkdir(dir, { recursive: true })
    let server, browser, host, client, page
    const messages = [],
      events = [],
      errors = []
    const previous = process.env.LIVE_SESSION
    const previousProfile = process.env.LIVE_PROFILE
    const previousModel = process.env.LIVE_MODEL
    try {
      host = await startLiveHost({ ...options.host, profile, listen: ['http', 'ws', 'unix'], origin })
      process.env.LIVE_SESSION = host.file
      process.env.LIVE_PROFILE = profile
      process.env.LIVE_MODEL = options.host?.model ?? 'talus'
      client = await connectLive(host.file, 'http')
      const targets = (await client.call('live.list')).targets.map((t) => t.target)
      const target = targets.find((t) => t.id === process.env.LIVE_MODEL)
      const read = () => client.call('live.observe', { target })
      const source = async () => {
        const { entry, files } = await client.call('live.query', { target, source: true })
        const result = readModelProjectSync({ entry, files })
        assert.ok(result.ok)
        return result.value
      }
      const apply = async (edit, status = 'applied', adapter = client) => {
        const { revision, writer, nextSequence } = await read()
        const result = await adapter.call('live.apply', {
          target,
          baseRevision: revision,
          changeId: { writer, sequence: nextSequence },
          ...edit,
        })
        assert.equal(result.status, status, JSON.stringify(result))
        events.push(result)
        return result
      }
      server = await createServer({
        configFile: resolve('packages/editor/vite.config.ts'),
        server: { port, strictPort: true, hmr: false },
        logLevel: 'error',
      })
      await server.listen()
      const forbidden = await fetch(origin + '/@fs/' + resolve(host.file))
      assert.notEqual(forbidden.status, 200)
      assert.equal((await fetch(origin + '/api/live-ticket', { method: 'POST' })).status, 403)
      browser = await chromium.launch({
        channel: 'chrome',
        headless: !(options.headed ?? process.env.LIVE_HEADED === '1'),
        chromiumSandbox: true,
        ...(options.watch && { handleSIGINT: false, args: ['--start-fullscreen'] }),
      })
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
      })
      page = await context.newPage()
      page.on('pageerror', (e) => {
        errors.push(e.message)
        console.error(e.message.slice(0, 460))
      })
      page.on('console', (e) => {
        messages.push(e.text().slice(0, 460))
        if (e.type() === 'error') console.error(e.text().slice(0, 460))
      })
      page.on('response', (r) => {
        if (r.status() >= 400) console.error(r.status(), r.url().slice(0, 125))
      })
      page.setDefaultTimeout(25000)
      const url =
        origin + '/?sample=' + (profile === 'canvas' ? 'live-canvas' : 'live-editor') + '&api=' + api
      await page.addInitScript(() => {
        window.displayEvents = []
        document.addEventListener('everlight:display', (e) => window.displayEvents.push(e.detail))
      })
      await options.prepare?.(page)
      await page.goto(url)
      async function shown(revision, name) {
        await page.waitForFunction(
          (n) => {
            const canvas = document.querySelector('.live-stage canvas')
            if (canvas?.dataset.fault) throw Error(canvas.dataset.fault)
            return canvas?.dataset.revision === String(n)
          },
          revision,
          { timeout: 60000 },
        )
        const data = await page
          .locator('.live-stage canvas')
          .evaluate((c) => ({ ...c.dataset, width: c.width, height: c.height }))
        const until = performance.now() + 6000
        const matches = (v) =>
          v.revision === revision &&
          v.frame === Number(data.frame) &&
          v.device === Number(data.device) &&
          v.phase === 'confirmed'
        while (!(await read()).views.some(matches)) {
          if (performance.now() > until) throw Error('Missing host acknowledgement')
          await delay(50)
        }
        if (name) {
          await page.waitForSelector('.live-stage canvas[data-phase="settled"]')
          await page.screenshot({ path: dir + '/' + name + '.png' })
        }
        events.push(data)
        if (!options.quiet)
          console.log(api, name ?? '', data.revision, data.groups, data.bed, data.adapter)
        return data
      }
      await test({ browser, host, client, page, url, dir, targets, target, read, apply, source, shown })
      if (options.watch && page.isClosed()) return
      await page.screenshot({ path: dir + '/last.png' })
      const lastDevice = await page.evaluate(() => {
        const device = Number(document.querySelector('.live-stage canvas').dataset.device)
        window.dispatchEvent(new PageTransitionEvent('pagehide'))
        return device
      })
      await page.waitForFunction(
        (device) => window.displayEvents.some((e) => e.phase === 'released' && e.device === device),
        lastDevice,
      )
      const trace = await page.evaluate(() => window.displayEvents)
      events.push({ trace })
      for (const { memory } of trace.filter((e) => e.phase === 'released')) {
        assert.equal(memory.handles, 0)
        assert.ok(Object.values(memory.live).every((n) => n === 0))
      }
      const until = performance.now() + 3000
      while (host.session.inspect().subscriptions || host.session.inspect().grants > 1) {
        if (performance.now() > until)
          assert.fail('View connections left active: ' + JSON.stringify(host.session.inspect()))
        await delay(20)
      }
      assert.deepEqual(errors, [])
    } finally {
      try {
        if (
          page &&
          !page.isClosed() &&
          (await page
            .locator('canvas')
            .count()
            .catch(() => 0))
        )
          await page.screenshot({ path: dir + '/last.png', timeout: 2500 }).catch(() => {})
        await writeFile(
          dir + '/result.json',
          JSON.stringify({ chrome: browser?.version(), api, messages, events, errors }, null, 2),
        )
      } finally {
        await browser?.close()
        await server?.close()
        client?.close()
        await host?.close()
        if (previous === undefined) delete process.env.LIVE_SESSION
        else process.env.LIVE_SESSION = previous
        if (previousProfile === undefined) delete process.env.LIVE_PROFILE
        else process.env.LIVE_PROFILE = previousProfile
        if (previousModel === undefined) delete process.env.LIVE_MODEL
        else process.env.LIVE_MODEL = previousModel
      }
    }
  })
}
