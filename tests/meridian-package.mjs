import assert from 'node:assert/strict'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { preview } from 'vite'

// Serve just the two standalone documents, with no source tree or shared
// assets available. Verify the normal startup path without QA uniforms first.
const outDir = await mkdtemp(join(tmpdir(), 'meridian-isolated-'))
await copyFile(process.argv[2] ?? 'dist/meridian-offline.html', join(outDir, 'meridian.html'))
await copyFile(process.argv[3] ?? 'dist/meridian-compare.html', join(outDir, 'compare.html'))
const origin = 'http://127.0.0.1:5285'
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { port: 5285, strictPort: true, host: '127.0.0.1' },
})
const b = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  const requests = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.on('request', (r) => requests.push([r.resourceType(), r.url().slice(0, 80)]))
  await p.goto(origin + '/meridian.html')
  await p.waitForFunction(
    () =>
      document.querySelector('canvas')?.width === 1440 &&
      document.querySelector('aside').innerText.includes('관람'),
  )
  await p.keyboard.press('c')
  await p.waitForTimeout(900)
  await p.screenshot({ path: '/tmp/meridian-isolated.jpg', quality: 96 })
  await p.keyboard.press('7')
  await p.waitForTimeout(310)
  await p.screenshot({ path: '/tmp/meridian-isolated-steps.jpg', quality: 95 })
  await p.goto(origin + '/compare.html')
  const slider = p.getByRole('slider')
  const buttons = p.getByRole('button')
  assert.equal(await buttons.count(), 9)
  for (let j = 0; j < 9; j++) {
    await p.keyboard.press(String(j + 1))
    assert.equal(await buttons.nth(j).getAttribute('aria-pressed'), 'true')
    const sizes = await p.evaluate(async () => {
      const items = [...document.images]
      await Promise.all(items.map((i) => i.decode()))
      return items.map((i) => [i.naturalWidth, i.naturalHeight])
    })
    assert(sizes.every(([w, h]) => w >= 1280 && h >= 720))
    assert.equal(await slider.inputValue(), '50')
    if (j === 0) await p.screenshot({ path: '/tmp/meridian-compare-wide.jpg', quality: 94 })
    await slider.focus()
    await slider.press('Home')
    assert.equal(await slider.inputValue(), '0')
    assert.equal(await p.locator('i').isVisible(), false)
    await slider.press('End')
    assert.equal(await slider.inputValue(), '100')
    assert.equal(await p.locator('i').isVisible(), false)
    await slider.press('ArrowLeft')
    assert.equal(await p.locator('i').isVisible(), true)
  }
  await buttons.nth(0).click()
  const box = await slider.boundingBox()
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await p.mouse.down()
  await p.mouse.move(box.x + box.width * 0.24, box.y + box.height / 2, { steps: 6 })
  await p.mouse.up()
  assert(Number(await slider.inputValue()) < 28)
  await p.setViewportSize({ width: 390, height: 844 })
  await buttons.nth(1).click()
  await p.evaluate(async () => {
    await Promise.all([...document.images].map((i) => i.decode()))
  })
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await p.screenshot({ path: '/tmp/meridian-compare-tall.jpg', quality: 94 })
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [
    ['document', origin + '/meridian.html'],
    ['document', origin + '/compare.html'],
  ])
  console.log('Two self-contained HTML documents. All 9 pairs decoded. Range and key controls passed.')
  // Send real browser touch input to the portrait canvas. Both contacts
  // need to retain their original role after crossing the centre line.
  const phone = await b.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  phone.on('pageerror', (e) => errors.push(e.message))
  phone.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const inputs = await phone.context().newCDPSession(phone)
  await phone.goto(origin + '/meridian.html?qa')
  await phone.waitForFunction(
    () => JSON.parse(document.querySelector('canvas').dataset.state || '{}').completedFaces >= 42,
  )
  assert.match(await phone.locator('aside').innerText(), /왼쪽/)
  const pose = () => phone.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  const send = (type, touchPoints) => inputs.send('Input.dispatchTouchEvent', { type, touchPoints })
  const initial = await pose()
  let left = { id: 1, x: 96, y: 557 }
  let right = { id: 2, x: 295, y: 566 }
  await send('touchStart', [left])
  await send('touchStart', [left, right])
  for (let k = 0; k < 12; k++) {
    left = { ...left, x: left.x + 7, y: left.y - 5 }
    right = { ...right, x: right.x - 13, y: right.y - 4 }
    await send('touchMove', [left, right])
  }
  await phone.waitForTimeout(460)
  const moved = await pose()
  await send('touchEnd', [])
  await phone.waitForTimeout(180)
  const released = await pose()
  await phone.waitForTimeout(330)
  const rested = await pose()
  assert(moved.z - initial.z > 0.4 && moved.x - initial.x > 0.35 && moved.foot >= 1)
  assert(initial.yaw - moved.yaw > 0.29 && moved.pitch - initial.pitch > 0.078)
  assert.equal(moved.audio, 'running')
  assert.deepEqual([released.x, released.z], [rested.x, rested.z])
  assert.deepEqual(errors, [])
  await phone.screenshot({ path: '/tmp/meridian-touch.jpg', quality: 95 })
  console.log('Two-finger travel, look, audio activation and release passed in touch emulation.')
} finally {
  await b.close()
  await server.close()
}
