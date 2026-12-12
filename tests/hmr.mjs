import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { normalizePath } from 'vite'
import { browserTest } from './browser.mjs'

// Substitute raw modules in memory. The Vite invalidation and worker loads
// are real, without writing to the artist's world or shader files.
const file = normalizePath(resolve('worlds/01-boreal.json'))
const other = normalizePath(resolve('worlds/02-solace.json'))
const shader = normalizePath(resolve('src/three/shading.ts'))
async function draft(path) {
  const w = JSON.parse(await readFile(path, 'utf8'))
  Object.assign(w.render, { bloom: 0, resolution: 0.5, terrainCells: 192 })
  return w
}
const source = await draft(file)
const modules = new Map([
  [file, '{'],
  [other, JSON.stringify(await draft(other))],
])
let revision = 0
const plugin = {
  name: 'hot-fixture',
  enforce: 'pre',
  async load(id) {
    const path = id.split('?')[0]
    if (modules.has(path) && id.includes('raw'))
      return 'export default ' + JSON.stringify(modules.get(path))
    if (id === shader) return (await readFile(shader, 'utf8')) + '\n// revision ' + revision
  },
}
await browserTest(
  async (browser, url, server) => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 660 } })
    const errors = []
    let workers = 0
    page.on('worker', () => workers++)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const slider = (name) => page.getByRole('slider', { name, exact: true })
    const ready = async (name) => {
      await button('Select world').filter({ hasText: name }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
    }
    async function select(name) {
      await button('Select world').click()
      await button(name).click()
      await ready(name)
    }
    const save = (data) => {
      modules.set(file, data ? JSON.stringify(data) : '{')
      server.watcher.emit('change', file)
    }
    const error = page.getByRole('alert')
    await page.goto(url + '?world=01-boreal.json')
    await error.waitFor()
    await page.evaluate(() => {
      window.keptCanvas = document.querySelector('canvas')
    })
    save(source)
    await ready('Boreal Reach')
    await error.waitFor({ state: 'hidden' })
    await button('Next key').click()
    await page.locator('canvas').dispatchEvent('wheel', { deltaY: 100 })
    await button('Set key').click()
    await button('Inspector (I)').click()
    await slider('Sun elevation').fill('23')
    await page.keyboard.press('f')
    await page.getByText('Free camera').waitFor()

    save(null)
    await error.waitFor()
    await ready('Boreal Reach')
    assert.equal(await slider('Sun elevation').inputValue(), '23')
    const changed = {
      ...source,
      name: 'HMR test',
      environment: { ...source.environment, wind: -19 },
      render: { ...source.render, bloom: 0.18, resolution: 0.6 },
    }
    save(changed)
    await ready('HMR test')
    await error.waitFor({ state: 'hidden' })
    assert.equal(await slider('Sun elevation').inputValue(), '23')
    assert.equal(await slider('Wind').inputValue(), '-19')
    assert.equal(await slider('Bloom').inputValue(), '0.18')
    const rasterScale = await page.locator('canvas').evaluate((c) => c.width / c.clientWidth)
    assert.ok(Math.abs(rasterScale - 0.6) < 0.002)
    assert.equal(workers, 1, 'Scalar edits can reuse the initial stage')
    revision++
    server.watcher.emit('change', shader)
    await page.getByText('Materials reloaded').waitFor()
    assert.equal(workers, 1, 'A shader-only stage replacement must keep CPU geometry')
    await page.getByText('Free camera').waitFor()
    assert.match(await page.locator('.time').innerText(), /^00:09:00/)

    const conflict = structuredClone(changed)
    conflict.name = 'Conflict'
    conflict.environment.elevation = 45
    conflict.camera[1].fov = 66
    save(conflict)
    await ready('Conflict')
    assert.match(await error.innerText(), /environment.elevation, camera/)
    assert.equal(await slider('Sun elevation').inputValue(), '23')
    await button('Dismiss error').click()
    await button('Close inspector').click()
    await button('Select world').click()
    const exported = page.waitForEvent('download')
    await button('Export world').click()
    const result = JSON.parse(await readFile(await (await exported).path(), 'utf8'))
    assert.equal(result.camera[1].fov, 52)
    assert.equal(result.environment.elevation, 23)
    assert.equal(result.environment.wind, -19)
    await select('Solace Basin')

    // A save to an inactive world must not replace the active one. Its
    // draft should receive changes when reopened, including error recovery.
    save({ ...conflict, name: 'Revisited' })
    await button('Select world').click()
    await button('Revisited').click()
    await ready('Revisited')
    await button('Inspector (I)').click()
    assert.equal(await slider('Sun elevation').inputValue(), '23')
    await select('Solace Basin')
    save(null)
    await button('Select world').click()
    await button('01-boreal.json (invalid)').click()
    await ready('Revisited')
    assert.match(await error.innerText(), /last valid draft/)
    assert.equal(await slider('Sun elevation').inputValue(), '23')
    save(conflict)
    await ready('Conflict')
    await error.waitFor({ state: 'hidden' })
    await button('Reload source').click()
    await page.waitForFunction(
      () => document.querySelector('[aria-label="Sun elevation"]')?.value === '45',
    )
    await button('Next key').click()
    await page.getByText('Cinematic').filter({ hasText: '66°' }).waitFor()
    assert.ok(await page.evaluate(() => window.keptCanvas === document.querySelector('canvas')))
    assert.deepEqual(errors, [])
    console.log(
      'PASS startup recovery, live edits, conflicts, export, inactive drafts, explicit reset, camera, time and canvas',
    )
  },
  [plugin],
)
