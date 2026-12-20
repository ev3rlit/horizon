import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'

const output = 'artifacts/deformation'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = [],
    requests = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text())
      console.error(message.text())
    }
  })
  page.on('request', (r) => {
    if (!r.url().startsWith('data:')) requests.push(r.url())
  })
  const url = pathToFileURL('artifacts/terrain-deformation.html').href
  await page.goto(url)
  const canvas = page.locator('canvas')
  const values = () =>
    page.locator('.value output').evaluateAll((nodes) => nodes.map((n) => Number(n.value)))
  const wait = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )
  const click = async (name) => {
    await page.getByRole('button', { name, exact: true }).click()
    await wait()
  }
  async function picture(label) {
    await wait()
    const metrics = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: innerWidth,
      overflow: Array.from(document.querySelectorAll('h2,.values,button,.info,.time'))
        .filter((n) => n.scrollWidth > n.clientWidth + 1)
        .map((n) => n.textContent),
    }))
    assert.equal(metrics.width, metrics.viewport, label)
    assert.deepEqual(metrics.overflow, [], label + ' overflow')
    const bytes = await page.screenshot({ path: output + '/' + label + '.png', fullPage: true })
    const { width, height, data } = PNG.sync.read(bytes)
    const box = await canvas.boundingBox()
    const rgb = [0, 0, 0]
    const y = Math.floor(box.y + box.height / 2)
    assert(y < height)
    for (let x = 0; x < width; x++)
      rgb[Math.floor((x * 3) / width)] += (data[4 * (y * width + x) + 1] * 3) / width
    console.log(label, await values(), rgb.map(Math.round))
    return rgb
  }
  await page.waitForFunction(
    () =>
      document.querySelector('#notice').hidden ||
      !document.querySelector('#notice').innerText.includes('준비'),
  )
  assert.deepEqual(errors, [])
  assert(await page.locator('#notice').isHidden(), await page.locator('#notice').textContent())
  const material = await picture('materials')
  await page.screenshot({ path: output + '/materials.jpg', fullPage: true, quality: 92 })
  assert(
    material[0] > material[2] + 15 && material[2] > material[1] + 15,
    'Materials should remain distinguishable',
  )
  const baseline = await values()
  assert(baseline[0] > baseline[1] && baseline[1] > baseline[2] && baseline[2] > 0)
  await page.locator('#force').fill('450')
  await wait()
  assert(
    (await values()).every((v, i) => v < baseline[i]),
    'Example pressure slider did not update the surfaces',
  )
  await page.locator('#force').fill('790')
  await wait()
  assert.deepEqual(await values(), baseline)
  for (const [width, height] of [
    [768, 1024],
    [375, 812],
  ]) {
    await page.setViewportSize({ width, height })
    await picture('size-' + width)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [button, name] of [
    ['높이', 'height'],
    ['압축도', 'compression'],
    ['법선', 'normals'],
  ]) {
    await click(button)
    await picture(name)
  }
  await click('재질')
  await click('낮은 시점')
  await picture('low')
  await click('낮은 시점')
  await click('+10초')
  assert((await values()).every((v, i) => v < baseline[i]))
  await click('복원 재생')
  await page.waitForFunction(() => parseFloat(document.querySelector('#clock').value) > 10.2)
  await click('일시 정지')
  await click('지우기')
  assert.deepEqual(await values(), [0, 0, 0])
  const box = await canvas.boundingBox()
  const x = box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.click(x, y)
  await wait()
  const first = await values()
  assert(first.every((v) => v > 0))
  await page.mouse.click(x, y)
  await wait()
  assert((await values()).every((v, i) => v > first[i]))
  await click('지우기')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForFunction(
    (baseline) =>
      Array.from(document.querySelectorAll('.value output')).every(
        (n, i) => Number(n.value) > baseline[i] * 1.15,
      ),
    first,
  )
  await page.mouse.up()
  await click('지우기')
  await page.locator('#force').fill('1610')
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Space')
  await wait()
  assert((await values()).every((v, i) => v > first[i]))
  await click('타이어')
  await click('예시')
  await picture('tire')
  await click('지우기')
  await page.mouse.move(x - 65, y + 220)
  await page.mouse.down()
  await page.mouse.move(x + 65, y - 220, { steps: 23 })
  await page.mouse.up()
  await wait()
  assert((await values()).every((v) => v > 0))
  await picture('drag')
  await click('원형')
  await click('예시')
  await picture('round')
  await click('지우기')
  assert.deepEqual(await values(), [0, 0, 0])
  assert.deepEqual(requests, [url])
  await page.close()
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  })
  mobile.on('pageerror', (e) => errors.push(e.message))
  mobile.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await mobile.goto(url)
  await mobile.locator('#notice').waitFor({ state: 'hidden' })
  await mobile.getByRole('button', { name: '지우기' }).tap()
  await mobile.waitForFunction(() =>
    Array.from(document.querySelectorAll('.value output')).every((n) => Number(n.value) === 0),
  )
  const plate = await mobile.locator('canvas').boundingBox()
  await mobile.touchscreen.tap(plate.width / 6, plate.y + plate.height / 2)
  await mobile.waitForFunction(() =>
    Array.from(document.querySelectorAll('.value output')).every((n) => Number(n.value) > 0),
  )
  await mobile.getByRole('button', { name: '낮은 시점' }).tap()
  assert.equal(await mobile.locator('#angle').getAttribute('aria-pressed'), 'true')
  await mobile.screenshot({ path: output + '/touch.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log(
    'PASS self-contained WebGPU bench, synchronized mouse/touch/keyboard input, recovery and debug modes',
  )
} finally {
  await browser.close()
}
