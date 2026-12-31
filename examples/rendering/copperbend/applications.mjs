import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { onDevice } from './browser.mjs'
import { output } from './build.mjs'
import { exercise } from './exercise.mjs'

/** Exercise the built gallery and editor from their normal sample lists.
 * Accept isolated build directories so testing need not replace other demo builds. */
const [editor = 'packages/editor/dist', gallery = 'artifacts/demos'] = process.argv.slice(2)
await onDevice(async (browser) => {
  await mkdir(output, { recursive: true })
  for (const [name, path] of [
    ['editor', editor],
    ['gallery', gallery],
  ]) {
    const server = await preview({
      root: resolve(path, '..'),
      configFile: false,
      build: { outDir: resolve(path) },
      preview: { host: '127.0.0.1', port: 0, open: false },
    })
    const url = 'http://127.0.0.1:' + server.httpServer.address().port
    const page = await browser.newPage({ viewport: { width: 1536, height: 960 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.log(name, msg.text().slice(0, 320))
    })
    try {
      if (name === 'editor') {
        await page.goto(url + '/?project=open')
        const entry = page.locator('a[href*="sample=copperbend"]')
        await entry.waitFor({ state: 'visible' })
        await entry.scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(output, 'editor-list.png') })
        await entry.click()
        await page.waitForURL(/sample=copperbend/)
      } else {
        await page.goto(url + '/rendering/demos/?api=webgl2&h=1080')
        const entry = page.locator('#catalogue a[href*="D23"]')
        await entry.waitFor({ state: 'attached' })
        await page.locator('button[aria-controls="catalogue"]').click()
        await entry.waitFor({ state: 'visible' })
        await entry.scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(output, 'gallery-list.png') })
        await entry.click()
        await page.waitForURL(/rendering\/copperbend\//)
      }
      const report = await exercise(page, name)
      assert.equal(report.first.api, name === 'editor' ? 'webgpu' : 'webgl2')
      assert.deepEqual(errors, [])
      console.log(name, report)
      await writeFile(join(output, name + '.json'), JSON.stringify(report, null, 2))
    } catch (error) {
      await page.screenshot({ path: join(output, name + '-failure.png') })
      console.error(errors)
      throw error
    } finally {
      await page.close()
      await server.close()
    }
  }
})
