// Run on locally built product hosts. Keep screenshots external to the compact evidence.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { PNG } from 'pngjs'
import { within } from '../../../../../../../packages/rendering/tools/gpu-guard.ts'
import { whenAvailable } from '../../../../../../../packages/rendering/tools/offline/trace-lock.mjs'
const [dir, host, apis = 'webgpu,webgl2', views = '0,1,2'] = process.argv.slice(2)
assert(['scan', 'editor'].includes(host))
const input = readFileSync(new URL('../inputs/observations.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x))
const hash = (b) => createHash('sha256').update(b).digest('hex')
for (const index of views.split(',').map(Number))
  for (const api of apis.split(',')) {
    assert([0, 1, 2].includes(index) && ['webgpu', 'webgl2'].includes(api))
    const stem = join(dir, [host, api, index].join('-'))
    if (existsSync(stem + '.json')) continue
    await whenAvailable(async () => {
      let server, browser
      try {
        await within(host + index + api, 90000, async () => {
          const {
            size: [width, height],
            stillView,
            stillEditView,
          } = input[index + 2]
          const r = { host, index, api, width, height, rows: [], errors: [] }
          server = await preview({
            configFile: false,
            root: resolve(dir),
            build: { outDir: host },
            preview: { host: '127.0.0.1', port: 5194, strictPort: true },
          })
          browser = await chromium.launch({
            channel: 'chrome',
            chromiumSandbox: true,
            ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
          })
          const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
          r.adapter = gpu.auxAttributes.glRenderer
          r.chrome = browser.version()
          assert(r.adapter && !/SwiftShader|software|llvmpipe/i.test(r.adapter))
          const page = await browser.newPage({
            viewport: { width: width + 334, height },
            deviceScaleFactor: 1,
          })
          page.on('pageerror', (e) => r.errors.push(e.message))
          let original
          for (const step of ['open', 'edit', 'undo']) {
            const start = performance.now()
            if (step === 'open')
              await page.goto(
                server.resolvedUrls.local[0] +
                  '?sample=spatial-scan&quality=path&renderer=raster&api=' +
                  api +
                  '&view=' +
                  (index ? 2 : 1) +
                  (index === 2 ? '&detail=1' : ''),
              )
            else
              await page
                .getByRole('button', { name: ['스캔 끄기', '해 반전', '틈 끄기'][index], exact: true })
                .click()
            const expected = step === 'edit' ? stillEditView : stillView
            const handle = await page.waitForFunction(
              ({ api, expected }) => {
                const err = document.querySelector('.print-view [role=alert]')
                if (err) throw Error(err.innerText)
                const c = document.querySelector('.print-view canvas[aria-label="실시간 촬영"]')
                if (c?.dataset.rendered !== expected || c.dataset.api !== api) return
                return [c.width, c.height, c.clientWidth, c.clientHeight]
              },
              { api, expected },
              { timeout: 33000 },
            )
            const readyMs = performance.now() - start
            assert.deepEqual(await handle.jsonValue(), [width, height, width, height])
            const b = await page
              .locator('.print-view canvas[aria-label="실시간 촬영"]')
              .screenshot({ timeout: 10000 })
            const png = PNG.sync.read(b)
            assert.deepEqual([png.width, png.height], [width, height])
            writeFileSync(stem + '-' + step + '.png', b)
            original ??= png.data
            let changed = 0,
              total = 0,
              bright = 0
            for (let p = 0; p < original.length; p += 4) {
              const diff =
                Math.abs(original[p] - png.data[p]) +
                Math.abs(original[p + 1] - png.data[p + 1]) +
                Math.abs(original[p + 2] - png.data[p + 2])
              if (diff > 12) changed++
              total += diff
              if (png.data[p] + png.data[p + 1] + png.data[p + 2] > 30) bright++
            }
            r.rows.push({ step, readyMs, expected, sha256: hash(b), changed, total, bright })
          }
          assert.deepEqual(r.errors, [])
          console.log(
            host,
            api,
            index,
            r.rows.map((row) => [row.step, Math.round(row.readyMs), row.changed, row.bright]),
          )
          writeFileSync(stem + '.json', JSON.stringify(r) + '\n')
        })
      } finally {
        await browser?.close()
        if (server) await server.close()
      }
    })
  }
