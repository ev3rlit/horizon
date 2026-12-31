// node --import tsx packages/rendering/tools/offline/trace-ui.mjs ROOT scan|editor webgpu|webgl2 1|2 [runtime]
import { preview } from 'vite'
import { chromium } from 'playwright'
import { whenAvailable } from './trace-lock.mjs'
import { within } from '../gpu-guard.ts'
import { resolve, join } from 'node:path'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const [out, host, api, shot, mode] = process.argv.slice(2)
assert(mode === undefined || mode === 'runtime')
const runtime = mode === 'runtime'
assert(
  ['scan', 'editor'].includes(host) && ['webgpu', 'webgl2'].includes(api) && ['1', '2'].includes(shot),
)
const result = { api, host, shot, steps: {}, errors: [] }
const id = 'inspect-' + [host, api, shot].join('-') + (runtime ? '-runtime' : '')
await whenAvailable(async () => {
  let browser, server
  try {
    await within(id, 90000, async () => {
      server = await preview({
        root: resolve(out),
        configFile: false,
        build: { outDir: host },
        preview: { host: '127.0.0.1', port: 5194, strictPort: true },
      })
      browser = await chromium.launch({
        channel: 'chrome',
        chromiumSandbox: true,
        ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      })
      const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
      result.device = gpu.auxAttributes.glRenderer
      assert(result.device && !/swiftshader|llvmpipe|software/i.test(result.device))
      const page = await browser.newPage({ viewport: { width: 1220, height: 800 } })
      page.on('pageerror', (e) => result.errors.push(e.message.slice(0, 240)))
      await page.goto(
        server.resolvedUrls.local[0] +
          '?sample=spatial-scan&quality=path&renderer=live&' +
          (runtime ? (shot === '2' ? 'look=amber&' : '') : 'still=1&') +
          'api=' +
          api +
          '&view=' +
          shot,
      )
      const canvas = '.print-view canvas[aria-label="GPU 경로 추적"]'
      const check = async (label, spp, filters = {}) => {
        const response = await page.waitForFunction(
          ({ canvas, spp, filters }) => {
            const error = document.querySelector('.print-view [role=alert]')?.textContent
            if (error) throw Error(error)
            const c = document.querySelector(canvas)
            if (!c?.dataset.rendered || Number(c.dataset.spp) !== spp) return false
            for (const [k, v] of Object.entries(filters)) {
              if (k === 'except' ? c.dataset.rendered === v : c.dataset[k] !== v) return false
            }
            return { ...c.dataset, pixels: c.width * c.height }
          },
          { canvas, spp, filters },
          { timeout: 30000 },
        )
        const data = await response.jsonValue()
        assert.equal(data.api, api)
        assert(data.film && data.pixels)
        console.log(label, data.spp, data.rendered, data.raw, data.paths)
        result.steps[label] = data
        return data
      }
      const first = await check('live', 1)
      if (runtime) {
        assert.equal(first.warm, String(shot === '2'))
        assert.equal(first.ev, shot === '2' ? '-4' : '0')
        // Count visibly published frames, including the worker, copies and browser scheduling.
        const stamps = await page.locator(canvas).evaluate(async (node) => {
          const frames = []
          const until = performance.now() + 30000
          while (frames.length < 25 && performance.now() < until) {
            await new Promise(requestAnimationFrame)
            const { rendered, history, paths, spp, raw } = node.dataset
            if (rendered && frames.at(-1)?.rendered !== rendered)
              frames.push({ rendered, history, paths, spp, raw, at: performance.now() })
          }
          return frames
        })
        assert.equal(new Set(stamps.map((s) => s.rendered)).size, 25)
        assert(stamps.every((s) => s.spp === '1' && +s.paths === first.pixels && s.raw === 'false'))
        assert(stamps.some((s) => +s.history > 1))
        result.stamps = stamps
        result.fps = 24000 / (stamps.at(-1).at - stamps[0].at)
        await page.getByRole('button', { name: '일시정지', exact: true }).click()
        const paused = await check('paused', 1)
        await page.getByRole('button', { name: '원본', exact: true }).click()
        const raw = await check('raw', 1, { raw: 'true' })
        await page.getByRole('button', { name: '복원', exact: true }).click()
        const restored = await check('restore', 1, { raw: 'false' })
        assert.equal(paused.film, raw.film)
        assert.equal(raw.film, restored.film)
        await page.getByRole('button', { name: '재생', exact: true }).click()
        await check('resumed', 1, { except: restored.rendered })
        await page.screenshot({ path: join(out, id + '.png') })
        assert.deepEqual(result.errors, [])
        console.log('Displayed FPS', result.fps)
        return
      }
      await page.getByLabel('출력 방식').selectOption('gpu')
      const proof = await check('review', 16)
      assert.equal(first.rendered, proof.rendered)
      assert.equal(+proof.paths, proof.pixels * 16)
      await page.getByRole('button', { name: '원본', exact: true }).click()
      const raw = await check('raw', 16, { raw: 'true' })
      assert.equal(raw.film, proof.film)
      await page.getByRole('button', { name: '복원', exact: true }).click()
      await check('restore', 16, { raw: 'false' })
      await page.getByRole('button', { name: shot === '1' ? /세로 가중치/ : /반경/ }).click()
      const edited = await check('edit', 16, { except: proof.rendered })
      assert.notEqual(edited.film, proof.film)
      await page.getByRole('button', { name: /원복/ }).click()
      const reset = await check('reset', 16, { rendered: proof.rendered })
      assert.equal(reset.film, proof.film)
      await page.screenshot({ path: join(out, id + '.png') })
      await page.getByLabel('출력 방식').selectOption('live')
      await check('back', 1, { rendered: first.rendered })
      assert.deepEqual(result.errors, [])
    })
  } catch (error) {
    result.failure = String(error)
    throw error
  } finally {
    if (browser) await browser.close()
    if (server) await server.close()
    writeFileSync(join(out, id + '.json'), JSON.stringify(result, null, 2) + '\n')
  }
})
