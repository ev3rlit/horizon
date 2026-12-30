import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const outdir = resolve('artifacts/multi-world-runtime/site')
await build({
  tsconfig: 'tsconfig.json',
  entryPoints: { verify: 'tests/multicore/web.mjs', 'cpu-worker': 'tests/multicore/web-worker.mjs' },
  outdir,
  bundle: true,
  platform: 'browser',
  target: 'es2023',
  format: 'esm',
  logLevel: 'error',
})
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? (existsSync(localChrome) ? localChrome : undefined),
  chromiumSandbox: true,
  args: ['--enable-unsafe-swiftshader'],
})
console.log('Chrome', browser.version())
try {
  for (const isolated of [true, false]) {
    const server = createServer((req, res) => {
      if (isolated) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
      }
      const file = req.url.slice(1).split('?')[0]
      if (!file) {
        res.setHeader('Content-Type', 'text/html')
        return res.end('<!DOCTYPE html><title>03</title>')
      }
      const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css' }[file.split('.').at(-1)]
      if (!mime || !/^[a-z.-]+$/.test(file) || !existsSync(resolve(outdir, file))) {
        res.writeHead(404)
        return res.end()
      }
      res.setHeader('Content-Type', mime + '; charset=utf-8')
      res.end(readFileSync(resolve(outdir, file)))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors = []
    const workers = new Set()
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('console', (m) => {
      if (m.text().startsWith('PASS')) console.log(m.text())
    })
    page.on('worker', (w) => {
      workers.add(w)
      w.once('close', () => workers.delete(w))
    })
    try {
      await page.goto(url)
      const schedules = process.argv.includes('--schedules')
      const result = await page.evaluate(
        async (extended) => await (await import('/verify.js')).verify(extended),
        schedules,
      )
      assert.equal(result.isolated, isolated)
      assert.ok(result.names.length >= (schedules ? 97 : 34))
      await page.goto(url + '/lab.html?workers=4')
      await page.waitForSelector('body[data-execution="resident"]', { state: 'attached' })
      await page.click('#split')
      await page.waitForSelector('#maps button:nth-of-type(100)', { timeout: 60000 })
      assert.equal(await page.locator('#maps button').count(), 100)
      for (let i = 0; i < 2; i++) {
        const before = await page.innerText('#tick')
        await page.click('#quick')
        await page.waitForSelector('body.compare', { state: 'attached' })
        await page.waitForFunction((t) => document.getElementById('tick').textContent !== t, before)
        await page.click('#showMaps')
        await page.waitForSelector('#overview:visible')
      }
      assert.equal(workers.size, 4)
      console.log('W8', isolated, await page.innerText('#tick'), workers.size, 'workers')
      await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')))
      for (let i = 0; i < 100 && workers.size; i++)
        await new Promise((resolve) => setTimeout(resolve, 50))
      assert.equal(workers.size, 0)
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  }
} finally {
  await browser.close()
}
