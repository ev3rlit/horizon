import { preview } from 'vite'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { dirname, basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { withGpuLock, within } from '../../../../../../packages/rendering/tools/gpu-guard.ts'

const [, , root, api, host, shot, out = dirname(fileURLToPath(import.meta.url)), part = 'all'] =
  process.argv
assert(
  ['scan', 'editor'].includes(host) && ['webgl2', 'webgpu'].includes(api) && ['1', '2'].includes(shot),
)
assert(['all', 'controls', 'switch'].includes(part))
const name = host + '-' + api + '-' + shot + (part === 'controls' ? '-controls' : '')
const result = { host, api, shot, part, errors: [], frames: [], exercises: [] }
await withGpuLock(async () => {
  const started = performance.now()
  const server = await preview({
    configFile: false,
    root: dirname(root),
    build: { outDir: basename(root) },
    preview: { host: '127.0.0.1', port: 5194, strictPort: true },
  })
  let browser
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      chromiumSandbox: true,
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    })
    await within(name, Math.max(1, 90000 - Math.ceil(performance.now() - started)), async () => {
      const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
      result.device = gpu.auxAttributes.glRenderer
      result.chrome = browser.version()
      assert(result.device && !/swiftshader|llvmpipe/i.test(result.device))
      const page = await browser.newPage({ viewport: { width: 900, height: 620 } })
      page.on('pageerror', (e) => result.errors.push(e.message.slice(0, 400)))
      page.on('console', (e) => {
        if (e.type() === 'error') result.errors.push(e.text().slice(0, 400))
      })
      await page.goto(
        server.resolvedUrls.local[0] +
          '?sample=spatial-scan&quality=path&api=' +
          api +
          '&view=' +
          shot +
          '&spp=1',
      )
      async function capture(label, backend, previous, list = result.frames) {
        await page.waitForFunction(
          ({ backend, previous }) => {
            const view = document.querySelector('.print-view')?.dataset.view
            const canvas = document.querySelector('.print-view canvas:not([hidden])')?.dataset
            return (
              !!document.querySelector('[role=alert]') ||
              (view && view !== previous && canvas?.rendered === view && canvas.api === backend)
            )
          },
          { backend, previous },
          { timeout: 85000 },
        )
        if (await page.locator('[role=alert]').count())
          throw Error(await page.locator('[role=alert]').first().textContent())
        const { source, view } = await page.locator('.print-view').evaluate((e) => ({ ...e.dataset }))
        const bytes = await page.locator('.print-view canvas:visible').screenshot({ timeout: 10000 })
        const { data } = PNG.sync.read(bytes)
        const colors = new Set()
        for (let i = 0; i < data.length; i += 4) colors.add(data.readUInt32BE(i))
        const frame = {
          label,
          backend,
          source,
          view,
          colors: colors.size,
          hash: createHash('sha256').update(data).digest('hex'),
        }
        list.push(frame)
        console.log(label, backend, view, colors.size)
        assert(colors.size > 32)
        return frame
      }
      const start = await capture('initial', api)
      const edits = result.exercises
      if (part !== 'switch')
        for (const [label, name, definition] of [
          ['wave', shot === '1' ? /세로 가중치/ : /반경/, true],
          ['mute', '스캔 끄기', false],
        ]) {
          const control = page.getByRole('button', { name })
          await control.click()
          const change = await capture(label, api, start.view, edits)
          assert.equal(change.source !== start.source, definition)
          assert.notEqual(change.hash, start.hash)
          await control.click()
          const restored = await capture(label + '-reset', api, change.view, edits)
          assert.deepEqual({ ...restored, label: start.label }, start)
        }
      if (part === 'controls') {
        assert.deepEqual(result.errors, [])
        result.passed = true
        return
      }
      let workerCount = 0
      page.on('worker', () => workerCount++)
      await page.getByRole('button', { name: '해 반전' }).click()
      const edit = await capture('edit', api, start.view)
      assert.notEqual(edit.hash, start.hash)
      await page.keyboard.press('f')
      const cpu = await capture('worker', 'cpu')
      assert.equal(cpu.view, edit.view)
      assert.equal(cpu.source, edit.source)
      const exposure = page.getByRole('slider', { name: /표시 노출/ })
      await exposure.focus()
      await page.keyboard.press('Home')
      await page.waitForSelector('canvas[data-ev="-6"]', { timeout: 5000 })
      const dim = await capture('display', 'cpu')
      assert.equal(dim.view, edit.view)
      assert.notEqual(dim.hash, cpu.hash)
      for (const [button, keyName] of [
        ['안개', 'mist'],
        ...(shot === '2' ? [['따뜻한 발광', 'warm']] : []),
      ]) {
        const control = page.getByRole('button', { name: button })
        await control.click()
        await page.waitForSelector('canvas[data-' + keyName + '="true"]', { timeout: 5000 })
        const changed = await capture(keyName, 'cpu', undefined, edits)
        assert.notEqual(changed.hash, dim.hash)
        assert.equal(changed.view, dim.view)
        await control.click()
        await page.waitForSelector('canvas[data-' + keyName + '="false"]', { timeout: 5000 })
        const restored = await capture(keyName + '-reset', 'cpu', undefined, edits)
        assert.deepEqual({ ...restored, label: dim.label }, dim)
      }
      assert.equal(workerCount, 1)
      result.workers = workerCount
      await page.keyboard.press('f')
      const back = await capture('return', api)
      assert.equal(back.hash, edit.hash)
      await page.keyboard.press('r')
      const reset = await capture('reset', api, edit.view)
      assert.equal(reset.view, start.view)
      assert.equal(reset.hash, start.hash)
      assert.deepEqual(result.errors, [])
      result.passed = true
    })
  } catch (error) {
    result.failure = String(error).slice(0, 750)
    console.error(result.failure, result.errors)
    process.exitCode = 1
  } finally {
    await browser?.close()
    await server.close()
    result.elapsedMs = performance.now() - started
    if (!result.failure && result.elapsedMs >= 90000) {
      result.failure = 'Total browser job exceeded 90 s including setup and close'
      result.passed = false
      process.exitCode = 1
    }
    writeFileSync(join(out, name + '.json'), JSON.stringify(result, null, 2) + '\n')
  }
})
