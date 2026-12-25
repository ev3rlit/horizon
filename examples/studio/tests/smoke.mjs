import { launch } from '../../../tests/launch.mjs'
import { browserTest } from './browser.mjs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
const dir = 'artifacts/smoke'
await mkdir(dir, { recursive: true })
const browser = process.argv.includes('--browser')
const mode = browser ? 'browser' : 'electron'
const errors = []
function inspect(data) {
  const { width, height, data: d } = PNG.sync.read(data)
  let sum = 0,
    squares = 0,
    n = 0,
    r = 0,
    b = 0
  for (let y = Math.floor(height * 0.15); y < height * 0.8; y += 3)
    for (let x = 0; x < width; x += 3) {
      const k = (y * width + x) * 4,
        brightness = d[k] + d[k + 1] + d[k + 2]
      sum += brightness
      squares += brightness * brightness
      n++
      r += d[k]
      b += d[k + 2]
    }
  const sigma = Math.sqrt(squares / n - (sum / n) ** 2)
  assert.ok(sigma > 55, 'Viewport is blank or low contrast, sigma ' + sigma)
  return { width, height, tint: Math.round((r - b) / n), sigma: Math.round(sigma) }
}
async function run(page, base, electron) {
  page.setDefaultTimeout(30000)
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  if (base) await page.goto(base + '?world=01-boreal.json')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const ready = () => page.locator('.loading').waitFor({ state: 'hidden' })
  const selector = button('월드 선택')
  const name = async (text) => {
    await selector.filter({ hasText: text }).waitFor()
    await ready()
  }
  async function snap(label) {
    const file = dir + '/' + mode + '-' + label + '.png'
    const pixels = await page.screenshot({ path: file, scale: 'css' })
    const stats = inspect(pixels)
    console.log(label, stats)
    return stats
  }
  await name('Boreal Reach')
  const backend = await page.locator('.backend').innerText()
  console.log(mode, backend)
  if (browser) assert.match(backend, /^WebGPU/)
  // Verify that the same live canvas survives each data swap.
  await page.evaluate(() => {
    window.firstCanvas = document.querySelector('canvas')
  })
  const cool = await snap('boreal')
  await button('다음 키').click()
  await page.locator('.time').filter({ hasText: '00:09:00' }).waitFor()
  await page.keyboard.press('f')
  await page.getByText('자유 카메라').waitFor()
  await page.keyboard.down('w')
  await page.waitForTimeout(300)
  await page.keyboard.up('w')
  await page.locator('canvas').dispatchEvent('wheel', { deltaY: 100 })
  await button('키 저장').click()
  await page.getByText('경로 카메라').waitFor()
  await button('속성 (I)').click()
  await page.getByLabel('품질 설정').selectOption('draft')
  await ready()
  await page.waitForFunction(
    () => document.querySelector('input[aria-label="렌더 배율"]')?.value === '0.5',
  )
  await page.getByRole('slider', { name: '태양 고도' }).fill('22')
  await snap('inspector')
  await button('속성 닫기').click()
  await button('재생').click()
  await page.waitForFunction(() => !document.querySelector('.time').textContent.startsWith('00:09:00'))
  await button('일시 정지').click()
  await page.keyboard.press('r')
  await page.locator('.time').filter({ hasText: '00:00:00' }).waitFor()
  {
    const download = async (act) => {
      // Electron uses the operating system's save dialog. Select a path only
      // for this test session and wait for the native DownloadItem to finish.
      if (electron) {
        const out = resolve(dir, 'desktop-download')
        await electron.evaluate(({ session }, path) => {
          globalThis.saved = new Promise((resolve) => {
            session.defaultSession.once('will-download', (_event, item) => {
              item.setSavePath(path)
              item.once('done', (_e, state) => resolve(state))
            })
            setTimeout(() => resolve('timeout'), 30000).unref()
          })
        }, out)
        await act()
        assert.equal(await electron.evaluate(() => globalThis.saved), 'completed')
        return readFile(out)
      }
      const pending = page.waitForEvent('download')
      await act()
      return readFile(await (await pending).path())
    }
    const png = await download(() => button('캡처').click())
    const stats = inspect(png)
    assert.equal(stats.width, Math.round(cool.width / 2))
    await writeFile(dir + '/frame.png', png)
    await selector.click()
    const exported = await download(() => button('JSON 내보내기').click())
    const data = JSON.parse(exported)
    assert.equal(data.environment.elevation, 22)
    assert.equal(data.render.terrainCells, 384, 'Preview quality must preserve the terrain')
    assert.equal(data.render.resolution, 0.5)
    assert.equal(data.render.bloom, 0)
    assert.equal(data.camera.length, 4)
    assert.equal(data.camera[1].fov, 52, 'Edited free camera FOV is serialized in the selected key')
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
    await page.getByRole('alert').waitFor()
    await name('Boreal Reach')
    await button('오류 닫기').click()
    data.name = 'Round trip'
    await page.locator('input[type=file]').setInputFiles({
      name: 'edited.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
    await name(data.name)
    // A valid document can fail in procedural generation. Do not replace the
    // active file or its menu entry until the candidate's first frame works.
    const invalid = structuredClone(data)
    invalid.name = 'Broken viaduct'
    invalid.architecture.features[0].path = [
      [0, 0, 0],
      [0, 0, 0],
    ]
    await page.locator('input[type=file]').setInputFiles({
      name: 'edited.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(invalid)),
    })
    await page.getByRole('alert').filter({ hasText: '고가교 구간 0의 길이가 1cm 미만입니다.' }).waitFor()
    await button('오류 닫기').click()
    await name(data.name)
    await selector.click()
    await button(data.name).waitFor()
    assert.equal(await button('Broken viaduct').count(), 0)
  }
  await button('Solace Basin').click()
  await name('Solace Basin')
  const warm = await snap('solace')
  assert.ok(warm.tint - cool.tint > 55)
  await page.keyboard.press('h')
  await page.locator('header').waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await selector.click()
  await button('Boreal Reach').click()
  await name('Boreal Reach')
  assert.ok(await page.evaluate(() => window.firstCanvas === document.querySelector('canvas')))
  await snap('return')
  assert.equal(
    await page.locator('canvas').evaluate((c) => c.width),
    Math.round(cool.width / 2),
    'Session edits survive world switches',
  )
  assert.deepEqual(errors, [])
}
if (browser)
  await browserTest(async (b, url) => {
    const page = await b.newPage({ viewport: { width: 1100, height: 720 } })
    await run(page, url)
  })
else {
  const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
  const app = await launch([
    process.argv.includes('--asar') ? `artifacts/${name}-${version}.asar` : '.',
    '--world=01-boreal.json',
  ])
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1220, 790))
    await run(page, undefined, app)
  } finally {
    await app.close()
  }
}
console.log('PASS', mode)
