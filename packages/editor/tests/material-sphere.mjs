import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import { run, root, settle } from './launch.mjs'
import { download, shot } from './actions.mjs'

// Count changed pixels inside the sphere, excluding the toolbar, text and floor.
function difference(a, b) {
  const x = PNG.sync.read(a),
    y = PNG.sync.read(b)
  assert.deepEqual([x.width, x.height], [y.width, y.height])
  let changed = 0,
    total = 0
  const radius = Math.min(x.width, x.height) * 0.28
  for (let j = 0; j < x.height; j++)
    for (let i = 0; i < x.width; i++) {
      if ((i - x.width / 2) ** 2 + (j - x.height / 2) ** 2 > radius ** 2) continue
      const n = 4 * (j * x.width + i)
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(x.data[n + k] - y.data[n + k])))
      if (d > 4) changed++
      total++
    }
  return changed / total
}

// Measure fine detail using one-pixel second differences in the centre of the specimen.
// This excludes the silhouette, controls and text, and ignores a uniform exposure offset.
function detail(image) {
  const { width, height, data } = PNG.sync.read(image)
  const r = Math.floor(Math.min(width, height) / 5)
  let sum = 0
  for (let y = -r; y < r; y++) {
    for (let x = -r; x < r; x++) {
      const i = 4 * ((y + Math.floor(height / 2)) * width + x + Math.floor(width / 2))
      for (let c = i; c < i + 3; c++) {
        sum += Math.abs(data[c - 4] + data[c + 4] - 2 * data[c])
        sum += Math.abs(data[c - 4 * width] + data[c + 4 * width] - 2 * data[c])
      }
    }
  }
  return sum / (4 * r * r * 6)
}

await run(async ({ open, dir, save }) => {
  const offline = !!process.env.SPHERE_OFFLINE
  const page = await open(1440, 900, offline ? '&project=open' : '&sample=material-sphere')
  const network = []
  if (offline) {
    await page.goto('about:blank')
    await page.context().setOffline(true)
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) network.push(r.url())
    })
    const file = pathToFileURL(
      process.env.SPHERE_FOLDER
        ? join(process.env.SPHERE_FOLDER, 'index.html')
        : join(root, 'artifacts/catalog/previews/index.html'),
    ).href
    await page.goto(file)
    const links = page.locator('figure a[href^="sphere.html"]')
    assert.equal(await links.count(), 903)
    await page.locator('a[href="sphere.html?material=copper"]').click()
    await page.getByLabel('재질 상태').selectOption('oxidized')
  }
  page.setDefaultTimeout(45000)
  const stage = page.locator('.ms-stage')
  const canvas = stage.locator('canvas')
  const quality = page.getByLabel('시편 해상도')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const change = async (name, value) => {
    await page.getByRole('slider', { name, exact: true }).evaluate((el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, value)
    await settle(page)
  }
  const ready = async (size = 256) => {
    await page.waitForFunction(
      (n) =>
        document.querySelector('.ms-stage canvas[data-size="' + n + '"][data-rendered]') &&
        !document.querySelector('.ms-spin'),
      size,
      { timeout: 90000 },
    )
    await settle(page)
  }
  await ready(2048)
  assert.equal(await quality.inputValue(), '2048')
  assert.deepEqual(
    await quality
      .locator('option')
      .evaluateAll((items) => items.map((o) => Number(o.value)).sort((a, b) => a - b)),
    [128, 256, 512, 1024, 2048],
  )
  const api = await canvas.getAttribute('data-api')
  if (process.env.GL && !offline) assert.equal(api, 'WebGL 2')
  assert.ok(['WebGL 2', 'WebGPU'].includes(api))
  const bake = await canvas.getAttribute('data-bake')
  assert.equal(bake, api === 'WebGPU' ? 'webgpu' : 'webgl2')
  assert.equal(await page.locator('.ms-item').count(), 903)
  const capture = async (name) => {
    await settle(page)
    return canvas.screenshot({ path: join(dir, name + '.png') })
  }
  await shot(page, dir, 'browser')
  await quality.selectOption('256')
  await ready()
  const initial = await capture('initial')
  const result = { api, bake, offline }
  await button('조명').click()
  await change('방위각', 72)
  result.light = difference(initial, await capture('light'))
  assert.ok(result.light > 0.15)
  await button('조명 초기화').click()
  result.lightReset = difference(initial, await capture('light-reset'))
  assert.ok(result.lightReset < 0.001)
  await button('재질').click()
  await change('거칠기', 0.84)
  await ready()
  const matte = await capture('matte')
  result.roughness = difference(initial, matte)
  assert.ok(result.roughness > 0.02)
  await button('원본 비교').click()
  await ready()
  result.compare = difference(initial, await capture('original'))
  assert.ok(result.compare < 0.001)
  await button('원본 비교').click()
  await ready()
  await button('실행 취소').click()
  await ready()
  result.undo = difference(initial, await capture('restored'))
  assert.ok(result.undo < 0.001)
  await button('다시 실행').click()
  await ready()
  const graph = await download(page, dir, button('그래프 저장'), 'copper.material.json')
  assert.equal(graph.source.program.compose[1].options.body.compose[0].options.roughness, 0.84)
  assert.equal(graph.catalog.variant, 'oxidized')
  const box = await canvas.boundingBox()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 123, y + 38, { steps: 8 })
  await page.mouse.up()
  result.turn = difference(matte, await capture('turned'))
  assert.ok(result.turn > 0.1)
  await button('시점 초기화').click()
  result.cameraReset = difference(matte, await capture('camera-reset'))
  assert.ok(result.cameraReset < 0.001)
  await page.keyboard.down('Shift')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 168, y - 74, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  result.lightDrag = difference(matte, await capture('dragged-light'))
  assert.ok(result.lightDrag > 0.1)
  await button('조명').click()
  await button('사광').click()
  await shot(page, dir, 'lighting')
  await button('조명 초기화').click()
  await button('재질').click()
  await button('자동 회전').click()
  const start = Number(await canvas.getAttribute('data-rendered'))
  await page.waitForFunction(
    (n) => Number(document.querySelector('.ms-stage canvas')?.dataset.rendered) > n + 4,
    start,
  )
  await button('회전 정지').click()
  await button('시점 초기화').click()
  await page.getByLabel('재질 상태').selectOption('patinated')
  await ready()
  assert.ok(difference(initial, await capture('patinated')) > 0.5)
  await page.getByLabel('재질 상태').selectOption('oxidized')
  await ready()
  assert.equal(await page.getByRole('slider', { name: '거칠기' }).inputValue(), '0.84')
  assert.ok(difference(matte, await capture('reselected')) < 0.001)
  if (!offline && api === 'WebGPU') {
    await quality.selectOption('512')
    await ready(512)
    await shot(page, dir, 'high')
    await quality.selectOption('256')
    await ready()
  }
  const search = page.getByLabel('재질 검색')
  await search.fill('concrete_debris')
  await button('concrete_debris').click()
  await ready()
  const roughness = page.getByRole('slider', { name: '거칠기', exact: true })
  const before = await roughness.inputValue()
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -Math.log(2.5) / 0.0014)
  await stage.getByText('250%', { exact: true }).waitFor()
  const low = await capture('concrete-256')
  await quality.selectOption('2048')
  await ready(2048)
  assert.equal(await canvas.getAttribute('data-bake'), bake)
  assert.equal(await button('확대율 초기화').innerText(), '250%')
  assert.equal(await roughness.inputValue(), before)
  const high = await capture('concrete-2048')
  result.concrete = {
    zoom: 2.5,
    changed: difference(low, high),
    detail256: detail(low),
    detail2048: detail(high),
  }
  assert.ok(result.concrete.changed > 0.02)
  assert.ok(result.concrete.detail2048 > result.concrete.detail256)

  // Replacing a pending request must restore the selected size and the original view.
  await quality.selectOption('1024')
  await stage.locator('.ms-spin').waitFor()
  await quality.selectOption('256')
  await ready()
  result.concrete.restored = difference(low, await capture('concrete-restored'))
  assert.ok(result.concrete.restored < 0.001)
  assert.equal(await canvas.getAttribute('data-size'), '256')
  assert.equal(await roughness.inputValue(), before)
  await button('시점 초기화').click()
  assert.equal(await button('확대율 초기화').innerText(), '100%')
  assert.equal(await quality.inputValue(), '256')
  // Use an ordinary catalog entry on the existing sphere. Exercise all
  // four physical controls through the UI and read back the saved graph.
  await search.fill('concrete_wall_009')
  await button('concrete_wall_009').click()
  await quality.selectOption('512')
  await ready(512)
  const group = page.getByRole('group', { name: '미세 구조', exact: true })
  const controls = ['밝기 잔무늬 강도', '밝기 잔무늬 간격', '법선 요철 깊이', '법선 요철 간격']
  const keys = ['lumaDetail', 'lumaSizeM', 'normalDepthM', 'normalSizeM']
  const inputs = controls.map((name) => group.getByRole('slider', { name, exact: true }))
  assert.equal(await group.getByRole('slider').count(), 4)
  const values = () => Promise.all(inputs.map(async (s) => Number(await s.inputValue())))
  const setLevel = async (j, amount) => {
    const before = await values()
    const min = Number(await inputs[j].getAttribute('min'))
    const max = Number(await inputs[j].getAttribute('max'))
    assert.ok(max > min && min >= 0)
    await change(controls[j], min + (max - min) * amount)
    await ready(512)
    const after = await values()
    for (const i of keys.keys()) if (i !== j) assert.equal(after[i], before[i], keys[i])
  }
  await setLevel(0, 0)
  await setLevel(2, 0)
  await setLevel(1, 0.67)
  await setLevel(3, 0.58)
  const neutral = await capture('detail-off')
  await setLevel(0, 0.78)
  const color = await capture('detail-pigment')
  await setLevel(2, 0.52)
  const both = await capture('detail-both')
  const detailValues = await values()
  const saved = await download(page, dir, button('그래프 저장'), 'detail.material.json')
  const options = saved.source.program.compose.find((c) => c.use === 'finish@1').options.body.compose[0]
    .options
  for (const [i, key] of keys.entries()) {
    const unit = key.endsWith('M') ? 1000 : 1
    assert.ok(Math.abs(options[key] * unit - detailValues[i]) < 1e-7, key)
  }
  await button('실행 취소').click()
  await ready(512)
  const undone = await capture('detail-undo')
  await button('다시 실행').click()
  await ready(512)
  const redone = await capture('detail-redo')
  assert.deepEqual(await values(), detailValues)
  result.microstructure = {
    pigment: difference(neutral, color),
    contour: difference(color, both),
    undo: difference(color, undone),
    redo: difference(both, redone),
    saved: Object.fromEntries(keys.map((k) => [k, options[k]])),
  }
  assert.ok(result.microstructure.pigment > 0.01)
  assert.ok(result.microstructure.contour > 0.01)
  assert.ok(result.microstructure.undo < 0.001 && result.microstructure.redo < 0.001)
  await group.scrollIntoViewIfNeeded()
  await shot(page, dir, 'microstructure')
  await quality.selectOption('256')
  await ready()
  await search.fill('byzantine_stone_wall')
  await button('byzantine_stone_wall').click()
  await ready(256)
  assert.deepEqual(
    (await download(page, dir, button('그래프 저장'), 'stone.material.json')).catalog.extentM,
    [2, 2],
  )
  await search.fill('검은 오크')
  await button('black_oak_veneer').click()
  await search.fill('황동')
  await button('brass').click()
  assert.equal(await group.count(), 0)
  await page.getByLabel('재질 상태').selectOption('handle')
  await quality.selectOption('128')
  await change('산화', 0.63)
  await ready(128)
  assert.equal(await page.locator('.ms-title h1').innerText(), '황동')
  await shot(page, dir, 'brass')
  const response = page.locator('.ms-response')
  await response.locator('summary').click()
  await response.locator('[data-optics="550"]').waitFor()
  const energy = () =>
    response.locator('[data-energy]').evaluateAll((nodes) => nodes.map((n) => parseFloat(n.textContent)))
  const green = await energy()
  await change('파장', 430)
  await change('입사각', 60)
  const violet = await energy()
  assert.equal(await response.locator('[data-optics]').getAttribute('data-optics'), '430')
  assert.notDeepEqual(green, violet)
  for (const sample of [green, violet]) {
    assert.equal(sample.length, 5)
    assert.ok(Math.abs(sample.reduce((a, b) => a + b) - 100) < 0.03)
    assert.ok(sample[4] <= 0.5)
  }
  result.spectrum = { green, violet }
  await response.scrollIntoViewIfNeeded()
  await shot(page, dir, 'spectrum')
  await response.locator('summary').click()
  const brass = await download(page, dir, button('그래프 저장'), 'handle.material.json')
  assert.equal(brass.source.program.compose[1].options.body.compose[0].options.oxide, 0.63)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, dir, 'phone')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await button('라이브러리 열기').click()
  await button('닫기').click()
  await page.setViewportSize({ width: 1580, height: 980 })
  if (!offline) {
    await button('캔버스에서 열기').click()
    const preview = page.locator('[data-material="preview"]')
    await preview.getByText(/catalog.x.brass · 112/).waitFor()
    const sw = preview.getByRole('button', { name: '구체 보기' })
    assert.equal(await sw.getAttribute('aria-pressed'), 'true')
    await preview.locator('canvas[data-rendered]').waitFor()
    await shot(page, dir, 'graph')
    await sw.click()
    await preview.getByLabel('2D 표면').waitFor()
    const copied = await download(page, dir, page.getByLabel('그래프 사본 저장'), 'from-graph.json')
    assert.deepEqual(copied.catalog, brass.catalog)
    assert.deepEqual(copied.source.program.compose, brass.source.program.compose)
  }
  assert.deepEqual(network, [])
  console.log(result)
  await save('sphere', result)
})
