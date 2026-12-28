// Use an isolated production bundle. Screenshots are not taken during timing runs.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { startBrowser, renderPage, shotIds, output } from './test-browser.mjs'

function difference(a, b) {
  const first = PNG.sync.read(a),
    second = PNG.sync.read(b)
  assert.equal(first.width, second.width)
  assert.equal(first.height, second.height)
  let changed = 0,
    sum = 0,
    peak = 0
  for (let i = 0; i < first.data.length; i += 4) {
    let max = 0
    for (let c = i; c < i + 3; c++) {
      const d = Math.abs(first.data[c] - second.data[c])
      max = Math.max(d, max)
      sum += d
    }
    if (max > 3) changed++
    peak = Math.max(peak, max)
  }
  return { changedPixels: changed, peak, mae: sum / (3 * first.width * first.height) }
}
const browser = await startBrowser()
const serial = []
const [onlyApi, onlyHeight] = process.argv.slice(2)
try {
  for (const [api, height, entry] of [
    ['webgpu', 1080, 'demos/?d=D21'],
    ['webgl2', 1080, 'demos/?d=D09'],
    ['webgpu', 2160, 'valley/?route=A'],
    ['webgl2', 2160, 'valley/?route=B'],
  ]) {
    if ((onlyApi && api !== onlyApi) || (onlyHeight && height !== Number(onlyHeight))) continue
    const { page, hardware, check, advance } = await renderPage(
      browser,
      api,
      height,
      '&time=1.875&paused=1',
      entry,
    )
    const key = api + '-' + height
    const report = { ...hardware, entry, shots: [] }
    const state = () => page.evaluate(() => ({ ...document.body.dataset }))
    const settle = async (after = 0) => {
      await page.waitForFunction(
        (n) => +document.body.dataset.frames > n && document.body.dataset.settled === '1',
        after,
      )
      return state()
    }
    await settle()
    assert.ok(new URL(page.url()).pathname.endsWith('/rendering/meadow/'))
    const unchanged = await state()
    await page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    assert.equal((await state()).frames, unchanged.frames)
    const hide = await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
    const change = async (k) => {
      const f = +(await state()).frames
      await page.keyboard.press(String(k))
      return await settle(f)
    }
    for (const id of await shotIds(page)) {
      const s = await change(id)
      assert.equal(+s.view, id)
      assert.equal(+s.time, 1.875)
      assert.equal(s.size, hardware.size.join('x'))
      if (id === 9) assert.ok(+s.visibleLeaves > 0)
      const shot = await page.screenshot({ path: join(output, key + '-' + id + '.jpg'), quality: 94 })
      assert.ok(shot.byteLength > 75000)
      report.shots.push({ id, eye: s.eye, instances: +s.instances, crowns: +s.crowns })
    }
    // Only wind changes. A stationary paused render uses the stable projection.
    await change(1)
    const reference = await page.screenshot()
    assert.equal((await change('g')).wind, 'false')
    const still = await page.screenshot()
    assert.equal((await change('g')).wind, 'true')
    const restored = await page.screenshot()
    report.wind = difference(reference, still)
    report.restore = difference(reference, restored)
    assert.ok(report.wind.changedPixels > height * height * 0.04)
    assert.ok(report.restore.mae < 0.05)
    await hide.evaluate((e) => e.remove())
    await page.mouse.move(71, 85)
    await page.keyboard.press('p')
    assert.ok(await page.locator('#profiler').isVisible())
    await page.locator('#tools').click()
    assert.ok(await page.locator('#reach').isVisible())
    assert.equal(await page.locator('#reach').evaluate((el) => getComputedStyle(el).opacity), '1')
    await page.screenshot({ path: join(output, key + '-settings.jpg'), quality: 91 })
    await page.locator('#view').click()
    await page.locator('#shots button').nth(2).click()
    await page.waitForFunction(() => document.body.dataset.view === '3')
    await page.locator('#gallery').click()
    assert.equal(await page.locator('#catalogue a').count(), 20)
    assert.equal(await page.locator('#catalogue [aria-label=D09]').count(), 0)
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#catalogue img')].every((img) => img.complete && img.naturalWidth),
    )
    await page.locator('#catalogue a[aria-current]').click()
    await page.keyboard.press('v')
    await page.waitForFunction(() => document.body.dataset.view === '4')
    await page.keyboard.press('Space')
    await advance(8)
    const at = await state()
    await page.keyboard.down('Shift')
    await page.keyboard.down('w')
    // Driver round trips before keydown and after keyup can include idle
    // animation frames. Measure twelve complete intervals with both keys down.
    await advance(14)
    report.strides = await page.evaluate(() =>
      window.framesForTest.slice(-13).map(({ pose: { x, z }, time }) => ({ x, z, time })),
    )
    await page.keyboard.up('w')
    await page.keyboard.up('Shift')
    assert.equal(report.strides.length, 13)
    const from = report.strides[0],
      to = report.strides.at(-1)
    const speed = (a, b) => Math.hypot(b.x - a.x, b.z - a.z) / (b.time - a.time)
    report.speed = speed(from, to)
    for (let k = 1; k < report.strides.length; k++)
      assert.ok(Math.abs(speed(report.strides[k - 1], report.strides[k]) - 42) < 0.001)
    assert.ok(Math.abs(report.speed - 42) < 0.001)
    const x = height * 0.8,
      y = height * 0.49
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 167, y - 46, { steps: 8 })
    await page.mouse.up()
    await page.mouse.wheel(0, -170)
    await advance(10)
    const p = await page.evaluate(() => window.framesForTest.at(-1).pose)
    assert.ok(p.height > 2.15 && p.yaw > 0.75)
    await page.keyboard.press('r')
    await advance(9)
    assert.equal((await state()).eye, at.eye)
    await page.keyboard.press('6')
    await advance(15)
    const flightStart = await state()
    await advance(21)
    const beforeStop = await state()
    await page.keyboard.press('a')
    await advance(6)
    const stopped = await state()
    await advance(6)
    assert.notEqual(flightStart.eye, beforeStop.eye)
    assert.equal(stopped.eye, (await state()).eye)
    assert.notEqual(await page.locator('#fps').innerText(), '—')
    await check()
    await page.close()
    serial.push(report)
    console.log(key, entry, report.wind, report.restore, report.speed)
  }
  assert.ok(serial.length)
  writeFileSync(
    join(output, ['checks', onlyApi, onlyHeight].filter(Boolean).join('-') + '.json'),
    JSON.stringify(serial, null, 2) + '\n',
  )
} finally {
  await browser.close()
}
