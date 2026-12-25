import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { normalizePath } from 'vite'
import { browserTest } from './browser.mjs'

// Substitute raw modules in memory. The Vite invalidation and worker loads
// are real, without writing to the artist's world or shader files.
const file = normalizePath(resolve('examples/studio/worlds/01-boreal.json'))
const other = normalizePath(resolve('examples/studio/worlds/02-solace.json'))
const ui = normalizePath(resolve('examples/studio/app/App.tsx'))
let editUi = false
let failShader = false
let badSource = false
const shader = normalizePath(resolve('src/three/shading.ts'))
// Prepare fixtures before opening Chromium. A code change must fail here
// if an injection point disappears, not time out waiting for a UI alert.
const replaceOnce = (input, anchor, value) => {
  assert.equal(input.split(anchor).length, 2, 'HMR 시험 대상이 유일하지 않습니다. ' + anchor)
  return input.replace(anchor, value)
}
const iteration = replaceOnce(await readFile(ui, 'utf8'), 'EVERLIGHT <b>ENGINE', 'EVERLIGHT <b>ITERATION')
const code = await readFile(shader, 'utf8')
const brokenMaterial = replaceOnce(
  code,
  'const sun = uniform(',
  "throw new Error('HMR 재질 시험 오류')\n const sun = uniform(",
)
// The output alpha depends on the water material. Replace the assignment
// without assuming its particular color or opacity expression.
const outputs = code.match(/^ +mat\.fragmentNode = .+$/gm)
assert.equal(outputs?.length, 1, '기본 표면의 fragmentNode 대입 위치를 확인하세요.')
const brokenProgram = replaceOnce(code, '  cameraPosition,', '  expression, cameraPosition,').replace(
  outputs[0],
  "    mat.fragmentNode = expression('everlightShaderError','vec4')",
)
assert.ok(brokenProgram.includes('everlightShaderError'))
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
  load(id) {
    const path = id.split('?')[0]
    if (modules.has(path) && id.includes('raw'))
      return 'export default ' + JSON.stringify(modules.get(path))
    if (path === ui && editUi) return iteration
    if (path === shader) {
      if (badSource) return brokenProgram
      if (failShader) return brokenMaterial
      return code + '\n// revision ' + revision
    }
  },
}
await browserTest(
  async (browser, url, server) => {
    const page = await browser.newPage({ viewport: { width: 1192, height: 660 } })
    const errors = []
    let workers = 0
    await page.addInitScript(() => {
      window.layoutErrors = []
      window.addEventListener('error', (e) => {
        if (e.message.includes('ResizeObserver loop')) window.layoutErrors.push(e.message)
      })
    })
    page.on('worker', () => workers++)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /GPUValidationError|GL_INVALID|INVALID_OPERATION|shader error/i.test(m.text())
      )
        errors.push(m.text().slice(0, 300))
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const slider = (name) => page.getByRole('slider', { name, exact: true })
    const ready = async (name) => {
      await button('월드 선택').filter({ hasText: name }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
    }
    async function select(name) {
      await button('월드 선택').click()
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
    // The canvas is an item in #surface, not a second row in the Studio shell.
    // Its CSS size must be independent of the raster's aspect and render scale.
    const checkViewport = () =>
      page.waitForFunction(() => {
        const c = document.querySelector('#surface > canvas')
        const s = c.parentElement
        return (
          c.clientWidth === s.clientWidth &&
          c.clientHeight === s.clientHeight &&
          c.width === Math.round(c.clientWidth * 0.5) &&
          c.height === Math.round(c.clientHeight * 0.5)
        )
      })
    await checkViewport()
    await page.keyboard.press('g')
    await page.waitForFunction(() => {
      const c = document.querySelector('#surface > canvas.gate')
      return (
        c &&
        Math.abs(c.clientWidth - 2.4 * c.clientHeight) <= 2 &&
        c.height === Math.round(c.clientHeight * 0.5)
      )
    })
    await page.keyboard.press('g')
    await checkViewport()
    await error.waitFor({ state: 'hidden' })
    await button('다음 키').click()
    await page.locator('canvas').dispatchEvent('wheel', { deltaY: 100 })
    await button('키 저장').click()
    await button('속성 (I)').click()
    await slider('태양 고도').fill('23')
    await page.keyboard.press('f')
    await page.getByText('자유 카메라').waitFor()

    save(null)
    await error.waitFor()
    await ready('Boreal Reach')
    assert.equal(await slider('태양 고도').inputValue(), '23')
    const changed = {
      ...source,
      name: 'HMR test',
      environment: { ...source.environment, wind: -19 },
      render: { ...source.render, bloom: 0.18, resolution: 0.6 },
    }
    save(changed)
    await ready('HMR test')
    await error.waitFor({ state: 'hidden' })
    assert.equal(await slider('태양 고도').inputValue(), '23')
    assert.equal(await slider('풍속').inputValue(), '-19')
    assert.equal(await slider('블룸').inputValue(), '0.18')
    console.log('device', await page.locator('.backend').innerText())
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas')
      return c.width === Math.round(c.clientWidth * 0.6)
    })
    const rasterScale = await page.locator('canvas').evaluate((c) => c.width / c.clientWidth)
    assert.ok(Math.abs(rasterScale - 0.6) < 0.002)
    assert.equal(workers, 1, 'Scalar edits can reuse the initial stage')
    await button('생성').click()
    const selected = page.getByLabel('생성기 선택')
    await selected.selectOption('corona')
    const getPixels = async () => {
      const pending = page.waitForEvent('download')
      await page.keyboard.press('p')
      return readFile(await (await pending).path())
    }
    const kept = await getPixels()
    await button('환경').click()
    assert.equal(await page.getByLabel('품질 설정').inputValue(), 'custom')
    await page.getByText('렌더 패스', { exact: true }).click()
    const reflection = page.getByRole('checkbox', { name: '수면 반사' })
    await reflection.click()
    await page.waitForFunction(
      () => document.querySelector('[aria-label="수면 반사"]')?.checked === false,
    )
    await ready('HMR test')
    assert.ok(!(await reflection.isChecked()))
    await page.locator('canvas').focus()
    assert.ok(!kept.equals(await getPixels()), 'Disabling reflections did not change the lake')
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await page.waitForFunction(() => document.querySelector('[aria-label="수면 반사"]')?.checked)
    await ready('HMR test')
    assert.equal(workers, 1, 'A pass toggle must not regenerate geometry')
    assert.ok(kept.equals(await getPixels()), 'Undo did not restore the reflected image')
    await button('생성').click()
    editUi = true
    server.watcher.emit('change', ui)
    await page.getByText('ITERATION', { exact: true }).waitFor()
    assert.equal(await selected.inputValue(), 'corona')
    assert.ok(await page.evaluate(() => window.keptCanvas === document.querySelector('canvas')))
    assert.ok(kept.equals(await getPixels()), 'UI refresh changed the viewport')
    failShader = true
    server.watcher.emit('change', shader)
    await error.filter({ hasText: 'HMR 재질 시험 오류' }).waitFor()
    assert.equal(await selected.inputValue(), 'corona')
    assert.ok(kept.equals(await getPixels()), 'Failed shader replaced the visible image')
    failShader = false
    badSource = true
    server.watcher.emit('change', shader)
    await error.filter({ hasText: 'everlightShaderError' }).waitFor()
    await page.locator('.loading').waitFor({ state: 'hidden' })
    assert.match(await error.innerText(), /셰이더 컴파일 오류/)
    console.log((await error.innerText()).split('\n')[0])
    assert.equal(await selected.inputValue(), 'corona')
    assert.ok(kept.equals(await getPixels()), 'Driver compilation error changed the rendered frame')
    badSource = false
    revision++
    server.watcher.emit('change', shader)
    await page.getByText('셰이더 반영 완료').waitFor()
    assert.equal(workers, 1, 'A shader-only stage replacement must keep CPU geometry')
    await page.getByText('자유 카메라').waitFor()
    assert.match(await page.locator('.time').innerText(), /^00:09:00/)

    assert.equal(await selected.inputValue(), 'corona')
    await error.waitFor({ state: 'hidden' })
    assert.ok(kept.equals(await getPixels()), 'Recovered shader changed the viewport')
    await button('환경').click()

    const conflict = structuredClone(changed)
    conflict.name = 'Conflict'
    conflict.environment.elevation = 45
    conflict.camera[1].fov = 66
    save(conflict)
    await ready('Conflict')
    assert.match(await error.innerText(), /environment.elevation, camera/)
    assert.equal(await slider('태양 고도').inputValue(), '23')
    await button('오류 닫기').click()
    await button('속성 닫기').click()
    await button('월드 선택').click()
    const exported = page.waitForEvent('download')
    await button('JSON 내보내기').click()
    const result = JSON.parse(await readFile(await (await exported).path(), 'utf8'))
    assert.equal(result.camera[1].fov, 52)
    assert.equal(result.environment.elevation, 23)
    assert.equal(result.environment.wind, -19)
    await select('Solace Basin')

    // A save to an inactive world must not replace the active one. Its
    // draft should receive changes when reopened, including error recovery.
    save({ ...conflict, name: 'Revisited' })
    await button('월드 선택').click()
    await button('Revisited').click()
    await ready('Revisited')
    await button('속성 (I)').click()
    assert.equal(await slider('태양 고도').inputValue(), '23')
    await select('Solace Basin')
    save(null)
    await button('월드 선택').click()
    await button('01-boreal.json (오류)').click()
    await ready('Revisited')
    assert.match(await error.innerText(), /마지막 정상 편집본/)
    assert.equal(await slider('태양 고도').inputValue(), '23')
    save(conflict)
    await ready('Conflict')
    await error.waitFor({ state: 'hidden' })
    await button('원본 다시 읽기').click()
    await page.waitForFunction(() => document.querySelector('[aria-label="태양 고도"]')?.value === '45')
    await button('다음 키').click()
    await page.getByText('경로 카메라').filter({ hasText: '66°' }).waitFor()
    assert.ok(await page.evaluate(() => window.keptCanvas === document.querySelector('canvas')))
    assert.deepEqual(errors, [])
    assert.deepEqual(await page.evaluate(() => window.layoutErrors), [])
    console.log(
      'PASS startup recovery, live edits, pass toggles and undo, conflicts, export, inactive drafts, explicit reset, UI refresh, shader failure/recovery, selection, camera, time and canvas',
    )
  },
  [plugin],
)
