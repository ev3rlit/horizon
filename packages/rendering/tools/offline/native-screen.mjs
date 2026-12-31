// One bounded real-device check. Readbacks below are explicit independent verification only.
import { preview } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { within } from '../gpu-guard.ts'
import { whenAvailable } from './trace-lock.mjs'
import { read } from './metrics.mjs'

const [out, api, shot, variant = 'base', host = 'scan'] = process.argv.slice(2)
assert(
  ['webgpu', 'webgl2'].includes(api) &&
    ['1', '2', '3'].includes(shot) &&
    ['scan', 'editor'].includes(host),
)
const modes = {
  base: '',
  measured: '&counters=1',
  edges: '&resolve=native',
  hybrid: '&visibility=raster',
  direct: '&reuse=direct',
  indirect: '&reuse=indirect',
  both: '&reuse=both',
  combined: '&resolve=native&visibility=raster&reuse=both',
}
assert(Object.hasOwn(modes, variant))
const size = read('shots').views[Number(shot) - 1].size
const stem = [host, api, shot, variant].join('-')
const record = { api, shot, variant, size, frames: [], errors: [], warnings: [] }
const hash = (data) => createHash('sha256').update(data).digest('hex')
await whenAvailable(async () => {
  let browser, server
  try {
    await within(stem, 90000, async () => {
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
      record.renderer = gpu.auxAttributes.glRenderer
      assert(record.renderer && !/swiftshader|llvmpipe|software/i.test(record.renderer))
      record.chrome = browser.version()
      const page = await browser.newPage()
      page.on('pageerror', (e) => record.errors.push(e.message))
      page.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) {
          record.warnings.push(m.text().slice(0, 2000))
          console.error(m.text().slice(0, 500))
        }
      })
      const url =
        server.resolvedUrls.local[0] +
        '?sample=spatial-scan&quality=path&renderer=live&still=1&api=' +
        api +
        '&view=' +
        (shot === '1' ? '1' : '2&look=amber') +
        (shot === '3' ? '&detail=1' : '') +
        modes[variant] +
        (api === 'webgpu' && variant !== 'base' ? '&counters=1' : '')
      const start = Date.now()
      await page.goto(url)
      const snapshot = async (kind, old, raw, stabilize) => {
        const now = Date.now()
        const data = await page
          .waitForFunction(
            ({ old, raw, stabilize }) => {
              const error = document.querySelector('.print-view [role=alert]')?.textContent
              if (error) throw Error(error)
              const c = document.querySelector('.print-view canvas[aria-label="GPU 경로 추적"]')
              if (!c?.dataset.rendered || c.dataset.rendered === old || c.dataset.raw !== String(raw))
                return
              if (stabilize !== undefined && c.dataset.stabilize !== String(stabilize)) return
              return { ...c.dataset, width: c.width, height: c.height }
            },
            { old, raw, stabilize },
            { timeout: 48000 },
          )
          .then((h) => h.jsonValue())
        assert.deepEqual([data.width, data.height], size)
        assert.equal(data.resident, 'true')
        assert.equal(data.api, api)
        assert.equal(data.spp, '1')
        const elapsedMs = Date.now() - now
        const receipt = { kind, ...data, elapsedMs }
        if (kind !== 'moving') {
          const image = await page
            .locator('.print-view canvas[aria-label="GPU 경로 추적"]')
            .evaluate((c) => {
              const ctx = c.getContext('2d')
              const pixels = ctx.getImageData(0, 0, c.width, c.height).data
              let lo = 255,
                hi = 0
              for (let j = 0; j < pixels.length; j += 4) {
                lo = Math.min(lo, pixels[j])
                hi = Math.max(hi, pixels[j])
              }
              return { lo, hi, data: c.toDataURL('image/png').split(',')[1] }
            })
          assert(image.hi - image.lo > 8, 'Blank frame')
          const png = Buffer.from(image.data, 'base64')
          receipt.sha256 = hash(png)
          if (kind === 'restored') writeFileSync(join(out, stem + '.png'), png)
        }
        console.log(kind, elapsedMs, data.rendered, data.paths)
        record.frames.push(receipt)
        return receipt
      }
      const a = await snapshot('restored', '', false)
      record.firstVerifiedMs = Date.now() - start
      assert.equal(+a.paths, size[0] * size[1])
      if (api === 'webgpu' && variant !== 'base') {
        const stats = JSON.parse(a.counters)
        assert.equal(stats[0] + stats[3], +a.paths)
        assert.equal(stats[12], 0)
        assert.equal(+a.readback, 64)
      } else assert.equal(+a.readback, 0)
      const click = (name) => page.getByRole('button', { name, exact: true }).click()
      await click('원본')
      const b = await snapshot('raw', '', true)
      await click('복원')
      const c = await snapshot('reprint', '', false)
      assert.equal(+b.paths, 0)
      assert.equal(+c.paths, 0)
      assert.equal(a.film, b.film)
      assert.equal(a.sha256, c.sha256)
      assert.notEqual(a.sha256, b.sha256)
      const panel = page.locator('.print-view details').filter({ hasText: '경로 추적 옵션' })
      await panel.locator('summary').click()
      const edge = panel.getByRole('checkbox', { name: '1:1 윤곽 안정화' })
      const before = await edge.isChecked()
      await edge.click()
      const d = await snapshot('refilter', '', false, !before)
      assert.equal(+d.paths, 0)
      assert.equal(d.film, a.film)
      assert.equal(+d.readback, 0)
      await edge.click()
      const e = await snapshot('undo', '', false, before)
      assert.equal(+e.paths, 0)
      assert.equal(e.sha256, a.sha256)
      await panel.locator('summary').click()
      await click('재생')
      const next = await snapshot('moving', a.rendered, false)
      assert.equal(+next.paths, size[0] * size[1])
      // 7.68 s has no frame index. Only consecutive indexed observations can share history.
      const following = await snapshot('moving', next.rendered, false)
      assert(+following.history > 1)
      assert(+following.bytes > 0 && +following.bytes <= 3 * 1024 ** 3)
      const active = await snapshot('moving', following.rendered, false)
      assert.equal(+active.paths, size[0] * size[1])
      await click('일시정지')
      await page
        .locator('.print-view canvas[aria-label="GPU 경로 추적"]')
        .evaluate((c) => c.getContext('2d').getImageData(0, 0, 1, 1).data[3])
      assert.deepEqual(record.errors, [])
      const assets = join(out, host, 'assets')
      const path = readdirSync(assets).find(
        (name) => name.startsWith('trace.worker-') && name.endsWith('.js'),
      )
      if (path) record.workerHash = hash(readFileSync(join(assets, path)))
      record.hostHash = hash(readFileSync(join(out, host, 'index.html')))
    })
  } catch (e) {
    record.errors.push(String(e))
    throw e
  } finally {
    await browser?.close()
    await server?.close()
    writeFileSync(join(out, stem + '.json'), JSON.stringify(record, null, 2) + '\n')
  }
})
