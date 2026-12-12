import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { normalizePath } from 'vite'
import { browserTest } from './browser.mjs'

// Substitute the raw module in memory and trigger real Vite invalidation.
// Never modify the developer's world or shader files.
const file = normalizePath(resolve('worlds/01-boreal.json'))
const shader = normalizePath(resolve('src/three/shading.ts'))
const source = JSON.parse(await readFile(file, 'utf8'))
let text = JSON.stringify({
  ...source,
  render: { ...source.render, bloom: 0, resolution: 0.5, terrainCells: 192 },
})
let revision = 0
const plugin = {
  name: 'hot-fixture',
  enforce: 'pre',
  async load(id) {
    if (id.startsWith(file + '?') && id.includes('raw')) return 'export default ' + JSON.stringify(text)
    if (id === shader) return (await readFile(shader, 'utf8')) + '\n// revision ' + revision
  },
}
await browserTest(
  async (browser, url, server) => {
    const page = await browser.newPage({ viewport: { width: 920, height: 620 } })
    page.on('pageerror', (e) => console.error(e.message))
    page.on('console', (m) => {
      if (m.text().includes('hot updated') || m.type() === 'error') console.log(m.text().slice(0, 220))
    })
    await page.goto(url)
    await page.getByText('Boreal Reach', { exact: true }).waitFor()
    await page.evaluate(() => {
      window.keptCanvas = document.querySelector('canvas')
    })
    await page.getByRole('button', { name: 'Next key' }).click()
    await page.keyboard.press('f')
    await page.getByText('Free camera').waitFor()
    text = '{'
    server.watcher.emit('change', file)
    await page.getByRole('alert').waitFor()
    await page.getByText('Boreal Reach', { exact: true }).waitFor()
    text = JSON.stringify({ ...source, name: 'HMR test' })
    server.watcher.emit('change', file)
    await page.getByText('HMR test', { exact: true }).waitFor()
    await page.getByRole('alert').waitFor({ state: 'hidden' })
    revision++
    server.watcher.emit('change', shader)
    await page.getByText('Materials reloaded').waitFor()
    await page.getByText('Free camera').waitFor()
    assert.match(await page.locator('.time').innerText(), /^00:09:00/)
    assert.ok(await page.evaluate(() => window.keptCanvas === document.querySelector('canvas')))
    console.log('PASS world error recovery, world and material HMR kept camera, playhead and canvas')
  },
  [plugin],
)
