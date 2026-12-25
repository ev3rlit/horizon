import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, shortcut } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'

const out = process.env.OUT ?? 'artifacts/map-test'
await mkdir(out, { recursive: true })
const original = JSON.parse(await readFile('examples/studio/worlds/04-stokksnes.json', 'utf8'))
const saved = resolve(out, '검은 모래.json')
await rm(saved, { force: true })
const result = await desktop(
  ['--world=04-stokksnes.json', '--frame=0', '--gate'],
  async ({ app, page, size, capture }) => {
    page.setDefaultTimeout(90000)
    await size(1392, 890)
    await page.waitForFunction(
      () => document.title.endsWith('Stokksnes') || !!document.querySelector('[role=alert]'),
    )
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const active = async (name) => assert.equal(await button(name).getAttribute('aria-pressed'), 'true')
    const map = page.locator('.terrain-map')
    const square = button('지도에서 카메라 이동')
    const ready = async () => {
      await square.waitFor()
      await page.waitForFunction(() => document.querySelector('.map-square')?.disabled === false)
    }
    await button('속성 (I)').click()
    await button('환경').click()
    const shore = page.getByRole('slider', { name: '물가 전이 깊이' })
    assert.equal(Number(await shore.inputValue()), original.water.shoreDepth)
    await shore.fill('0.04')
    await button('속성 닫기').click()
    await page.waitForFunction(() => document.querySelector('canvas').width === 1392)
    const start = await capture(out + '/initial.png')
    await page.keyboard.press('m')
    await ready()
    const focus = button('카메라 위치로 옮기기')
    assert.ok(await focus.isDisabled())
    await active('지형 지도')
    await active('32 km')
    const pixels = await map.locator('canvas').evaluate((canvas) => {
      const { width, height } = canvas
      const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data
      const colors = new Set()
      let water = 0,
        land = 0
      for (let i = 0; i < rgba.length; i += 4) {
        const [r, g, b, a] = rgba.subarray(i, i + 4)
        if (a !== 255) throw Error('미완성 지도')
        colors.add((r << 16) | (g << 8) | b)
        if (r < 30 && b > 50) water++
        else land++
      }
      return { width, height, colors: colors.size, water, land }
    })
    assert.ok(pixels.colors > 500 && pixels.water > 1000 && pixels.land > 1000)
    const panel = await map.evaluate((element) => {
      const rect = (s) => element.querySelector(s).getBoundingClientRect()
      return {
        below:
          rect('output').top >= rect('.map-square').bottom - 1 &&
          rect('.map-probe').top >= rect('output').bottom - 1,
        width: element.scrollWidth - element.clientWidth,
      }
    })
    assert.ok(panel.below && panel.width < 2, JSON.stringify(panel))
    assert.equal(await map.locator('polyline').count(), 2)
    assert.equal(
      await map.locator('svg[viewBox="0 0 384 384"] > circle').count(),
      original.bookmarks.length,
    )
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: out + '/map.png' })
    const pinned = await capture(out + '/pinned.png')
    const overlay = compare(start, pinned)
    await button('2 km').click()
    await button('500 m').click()
    await button('125 m').click()
    await ready()
    await active('125 m')
    await page.getByLabel('이동 높이').selectOption('12')
    const rect = await square.boundingBox()
    await square.click({ position: { x: rect.width * 0.38, y: rect.height * 0.4 } })
    await active('지표 추적')
    assert.match(await button('지표 추적').innerText(), /12\.00 m/)
    await page.mouse.move(10, 10)
    await button('카메라 중심으로').click()
    await ready()
    const pos = await map.locator('output').innerText()
    const [, x, z, kind, h] = pos.match(/X (-?\d+) · Z (-?\d+) · (수심|지면) (-?[0-9.]+) m/)
    const eye = original.camera[0].eye
    assert.ok(Math.abs(+x - eye[0] + 15) < 1 && Math.abs(+z - eye[2] + 12.5) < 1)
    await page.screenshot({ path: out + '/close.png' })
    await button('지형 참고 사진').click()
    await map.waitFor({ state: 'detached' })
    await page.locator('.guide-image img[data-serial="shore-02"]').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.guide').waitFor({ state: 'detached' })
    await page.keyboard.press('b')
    await button('시점 1 삭제').waitFor({ state: 'attached' })
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, saved)
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const doc = JSON.parse(await readFile(saved, 'utf8'))
    assert.deepEqual(doc.water, { ...original.water, shoreDepth: 0.04 })
    const bookmark = doc.bookmarks.at(-1)
    assert.equal(bookmark.id, 'view-1')
    assert.equal(bookmark.frame, 0)
    const y = kind === '수심' ? original.water.level : +h
    assert.ok(Math.abs(bookmark.eye[1] - y - 12) < 0.051)
    assert.equal(Math.round(bookmark.eye[0]), +x)
    assert.equal(Math.round(bookmark.eye[2]), +z)
    for (let k = 0; k < 3; k++)
      assert.ok(
        Math.abs(bookmark.target[k] - bookmark.eye[k] - original.camera[0].target[k] + eye[k]) < 1e-6,
      )
    assert.deepEqual(doc.camera, original.camera)
    await page.keyboard.press('r')
    assert.equal(await button('지표 추적').getAttribute('aria-pressed'), 'false')
    await page.keyboard.press('m')
    await ready()
    await button('32 km').click()
    await ready()
    const bounds = await square.boundingBox()
    await square.click({ position: { x: bounds.width * 0.48, y: bounds.height * 0.248 } })
    await active('지표 추적')
    await page.mouse.move(10, 10)
    await button('125 m').click()
    await ready()
    const span = async () =>
      +(await map.locator('.map-probe').innerText()).match(/최장 변 ([0-9.]+) m/)[1]
    const coarse = await span()
    assert.ok(coarse > 5)
    assert.ok(await focus.isEnabled())
    await page.screenshot({ path: out + '/coarse.png' })
    const destination = await map.locator('output').innerText()
    const location = destination.split(' · ').slice(0, 2).join(' · ')
    await focus.click()
    await page.getByText('카메라가 세부 중심 위에 있습니다.').waitFor()
    await ready()
    assert.ok(await focus.isDisabled())
    const fine = await span()
    assert.ok(fine < coarse * 0.2)
    await active('지표 추적')
    assert.ok((await map.locator('output').innerText()).startsWith(location))
    await page.screenshot({ path: out + '/fine.png' })
    const updated = resolve(out, '북쪽 능선.json')
    await rm(updated, { force: true })
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, updated)
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const moved = JSON.parse(await readFile(updated, 'utf8'))
    const [fx, fz] = moved.terrain.elevation.focus
    assert.equal('X ' + Math.round(fx) + ' · Z ' + Math.round(fz), location)
    assert.deepEqual(moved.camera, doc.camera)
    assert.deepEqual(moved.water, doc.water)
    assert.deepEqual(moved.bookmarks, doc.bookmarks)
    await page.keyboard.press(shortcut + 'z')
    await page.getByText('다른 시점의 지면 높이도 바뀔 수 있습니다.').waitFor()
    await ready()
    assert.equal(await span(), coarse)
    assert.equal(await map.locator('output').innerText(), destination)
    const add = button('정밀 지점 추가')
    await add.click()
    await map.getByText('□ 정밀 지점 1/8').waitFor()
    await ready()
    await active('지표 추적')
    assert.ok(await add.isDisabled())
    const extra = await span()
    assert.ok(extra < 2)
    await map.locator('summary').click()
    const anchor = resolve(out, '두 번째 지점.json')
    await rm(anchor, { force: true })
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, anchor)
    await page.locator('#surface > canvas').focus()
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const withSite = JSON.parse(await readFile(anchor, 'utf8'))
    assert.deepEqual(withSite.terrain.elevation.focus, original.terrain.elevation.focus)
    assert.deepEqual(withSite.terrain.elevation.detailSites, [[fx, fz]])
    assert.deepEqual(withSite.bookmarks, doc.bookmarks)
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: out + '/detail.png' })
    await page.keyboard.press('r')
    await button('정밀 지점 1 이동').click()
    await ready()
    await active('지표 추적')
    assert.equal(await span(), extra)
    assert.ok((await map.locator('output').innerText()).startsWith(location))
    await button('정밀 지점 1 삭제').click()
    await map.getByText('□ 정밀 지점 0/8').waitFor()
    await ready()
    assert.equal(await span(), coarse)
    assert.equal(await map.locator('output').innerText(), destination)
    return {
      shoreDepth: doc.water.shoreDepth,
      pixels,
      overlay,
      pos,
      bookmark,
      refocus: { location, coarse, fine, restored: true },
      detail: { extra, site: [fx, fz], focus: withSite.terrain.elevation.focus, restored: true },
    }
  },
)
await writeFile(out + '/results.json', JSON.stringify(result, null, 2) + '\n')
console.log(result)
