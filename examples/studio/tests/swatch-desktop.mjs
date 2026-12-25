// Exercise the packaged file: origin, mouse hit testing and a save/reopen
// through the actual document and output paths. Studio keeps DOM out of PNGs.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { desktop, shortcut } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { parseWorld } from 'everlight-engine/core'

const out = process.env.OUT ?? 'artifacts/swatch'
await mkdir(out, { recursive: true })
const digest = (b) => createHash('sha256').update(b).digest('hex')
const original = parseWorld(await readFile('examples/studio/worlds/03-krossa.json', 'utf8'))
const saved = resolve(out, '가을 강둑.json')
await rm(saved, { force: true })
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const args = ['--gate', ...(process.env.GL === '1' ? ['--webgl'] : [])]
const studio = await desktop(
  ['--world=03-krossa.json', '--frame=0', ...args],
  async ({ app, page, size, capture }) => {
    const button = (name) => page.getByRole('button', { name, exact: true })
    page.setDefaultTimeout(90000)
    await size(1440, 960)
    await page.waitForFunction(
      () => document.title.endsWith('Krossá Highlands') || !!document.querySelector('[role=alert]'),
    )
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('canvas').width === 1440)
    const initial = await capture(out + '/initial.png')
    await button('지형 참고 사진').click()
    await button('사진에서 재질색 선택').click()
    const pic = page.locator('.guide-image img')
    const marker = page.locator('.swatch-marker circle').first()
    const value = (label) => page.getByLabel(label + ' 색', { exact: true }).textContent()
    await marker.waitFor()
    assert.equal(await pic.getAttribute('data-serial'), 'lava-01')
    assert.equal(await page.getByLabel('색을 적용할 재질').inputValue(), 'high')
    assert.equal(await value('기존'), original.terrain.high)
    const info = await pic.evaluate((img) => {
      const { width, height } = img.getBoundingClientRect()
      const w = img.naturalWidth,
        h = img.naturalHeight
      const fit = Math.min(width / w, height / h)
      return { w, h, fit, left: (width - fit * w) / 2, top: (height - fit * h) / 2 }
    })
    // Red patches between the green moss hummocks.
    const wanted = { x: 596, y: 418 }
    await pic.click({
      position: { x: info.left + info.fit * wanted.x, y: info.top + info.fit * wanted.y },
    })
    const position = () =>
      marker.evaluate((node) => ({ x: node.cx.baseVal.value - 0.5, y: node.cy.baseVal.value - 0.5 }))
    const mark = await position()
    assert.ok(Math.hypot(wanted.x - mark.x, wanted.y - mark.y) < 2 / info.fit)
    await pic.press('ArrowRight')
    await pic.press('Shift+ArrowUp')
    assert.deepEqual(await position(), { x: mark.x + 1, y: mark.y - 10 })
    await pic.press('ArrowLeft')
    await pic.press('Shift+ArrowDown')
    assert.deepEqual(await position(), mark)
    // Decode the full image independently, then average the indicated
    // neighbourhood in linear sRGB. A scaled preview would yield other bytes.
    const sample = await pic.evaluate((img, { x, y }) => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      // Match the panel's CPU-oriented readback path. Accelerated JPEG
      // decode and CPU decode can round YCbCr to different sRGB bytes.
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
      ctx.drawImage(img, 0, 0)
      const { data } = ctx.getImageData(x - 5, y - 5, 11, 11)
      return (
        '#' +
        [0, 1, 2]
          .map((channel) => {
            let sum = 0
            for (let j = channel; j < data.length; j += 4) {
              const u = data[j] / 255
              sum += u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
            }
            const a = sum / 121
            return Math.round(255 * (a <= 0.0031308 ? 12.92 * a : 1.055 * a ** (1 / 2.4) - 0.055))
              .toString(16)
              .padStart(2, '0')
          })
          .join('')
      )
    }, mark)
    assert.equal(await value('사진'), sample)
    const keep = page.getByLabel('기존 밝기 유지')
    const amount = page.getByRole('slider', { name: '사진 색 혼합' })
    const apply = button('재질에 색 적용')
    await keep.uncheck()
    await amount.fill('100')
    assert.equal(await value('결과'), sample)
    await amount.fill('0')
    assert.ok(await apply.isDisabled())
    await keep.check()
    await amount.fill('75')
    const pigment = await value('결과')
    assert.notEqual(pigment, original.terrain.high)
    assert.notEqual(pigment, sample)
    const preview = compare(initial, await capture(out + '/preview.png'))
    await apply.click()
    await page.locator('.transfer-apply', { hasText: '적용됨' }).waitFor()
    assert.equal(await value('결과'), pigment)
    await page.locator('.notice').waitFor({ state: 'hidden' })
    const applied = await capture(out + '/studio.png')
    const delta = measureRGB(initial, applied)
    assert.ok(delta.max > 8, JSON.stringify(delta))
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await apply.hover()
    assert.ok(
      await apply.evaluate((el) => {
        const style = getComputedStyle(el)
        return style.color !== style.backgroundColor
      }),
      'The disabled button label should remain visible on hover',
    )
    await page.screenshot({ path: out + '/sampling.png' })
    await page.keyboard.press(shortcut + 'z')
    await page.locator('.notice', { hasText: '실행 취소' }).waitFor()
    assert.ok(await apply.isEnabled())
    const undo = compare(initial, await capture(out + '/undo.png'))
    await page.keyboard.press(shortcut + 'Shift+z')
    await page.locator('.notice', { hasText: '다시 실행' }).waitFor()
    assert.ok(await apply.isDisabled())
    const redo = compare(applied, await capture(out + '/redo.png'))
    await button('사진과 시점 저장').click()
    await page
      .getByRole('option', { name: 'LAVA-01 · 1 · #0', exact: true })
      .waitFor({ state: 'attached' })
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, saved)
    await page.locator('canvas').focus()
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const doc = parseWorld(await readFile(saved, 'utf8'))
    const entry = doc.bookmarks.pop()
    const { eye, target, fov } = original.camera[0]
    assert.deepEqual(entry, {
      id: 'view-1',
      label: 'LAVA-01 · 1',
      reference: 'lava-01',
      frame: 0,
      eye,
      target,
      fov,
    })
    const expected = structuredClone(original)
    expected.terrain.high = pigment
    assert.deepEqual(doc, expected)
    return {
      reference: 'lava-01',
      mark,
      sample,
      original: original.terrain.high,
      pigment,
      amount: 75,
      preserve: true,
      preview,
      delta,
      undo,
      redo,
      studio: digest(applied),
      applied,
    }
  },
)
const player = await desktop(
  ['--player', '--open=' + saved, '--bookmark=view-1', ...args],
  async ({ page, capture, size }) => {
    page.setDefaultTimeout(90000)
    await size(1440, 800)
    await page.waitForFunction(
      () => document.title.endsWith('Krossá Highlands') || !document.querySelector('#error')?.hidden,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await page.waitForFunction(() => document.querySelector('canvas').width === 1440)
    return capture(out + '/player.png')
  },
)
const { applied, ...details } = studio
const result = { ...details, player: digest(player), reopen: compare(applied, player) }
console.log(result)
await writeFile(out + '/results.json', JSON.stringify(result, null, 2) + '\n')
