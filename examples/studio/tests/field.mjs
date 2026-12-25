import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { desktop, asar, shortcut } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'
import { listPackage, extractFile } from '@electron/asar'

const out = process.env.OUT ?? 'artifacts/field-test'
await mkdir(out, { recursive: true })
const digest = (b) => createHash('sha256').update(b).digest('hex')
const archive = digest(await readFile(asar))
const catalog = JSON.parse(await readFile('docs/references/terrain.json', 'utf8'))
const notice = extractFile(asar, 'THIRD-PARTY-NOTICES.txt').toString()
assert.ok(notice.includes('produced using Copernicus WorldDEM-30') && notice.includes('Poly Haven'))
const paths = listPackage(asar)
for (const item of catalog.photos) {
  const path = paths.find((name) => name.includes(item.serial + '-') && name.endsWith('.jpg'))
  assert.ok(path, item.serial)
  assert.equal(digest(extractFile(asar, path.slice(1))), item.sha256)
  assert.ok(
    [item.title, item.author, item.file, item.licenseURL, item.sha256].every((text) =>
      notice.includes(text),
    ),
  )
}
console.log('packaged photos and credits', catalog.photos.length)
const original = JSON.parse(await readFile('examples/studio/worlds/03-krossa.json', 'utf8'))
const saved = resolve(out, '강둑의 빛.json')
await rm(saved, { force: true })
const studio = await desktop(
  ['--world=03-krossa.json', '--frame=0', '--gate'],
  async ({ app, page, size, capture }) => {
    const button = (name) => page.getByRole('button', { name, exact: true })
    const slider = (name) => page.getByRole('slider', { name, exact: true })
    page.setDefaultTimeout(90000)
    await size(1152, 750)
    await page.waitForFunction(
      () => document.title.endsWith('Krossá Highlands') || !!document.querySelector('[role=alert]'),
    )
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    const photos = () =>
      page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .map((r) => r.name)
          .filter((name) => /\/[a-z]+-\d\d-.*\.jpg$/.test(name)),
      )
    assert.deepEqual(await photos(), [])
    const start = await capture(out + '/initial.png')
    await button('지형 참고 사진').click()
    const pic = page.locator('.guide-image img')
    const loaded = async (id) => {
      await page.waitForFunction((id) => {
        const image = document.querySelector('.guide-image img')
        return image?.dataset.serial === id && image.naturalWidth > 0 && image.complete
      }, id)
      assert.ok((await pic.getAttribute('src')).includes(id))
    }
    await loaded('lava-01')
    // file: URLs do not always get ResourceTiming entries. Inspect all
    // image elements as well, and wait for the thumbnail strip to decode.
    assert.ok((await photos()).length <= 5)
    const firstCount = await page.locator('.guide img').evaluateAll(async (elements) => {
      await Promise.all(elements.map((e) => e.decode()))
      return new Set(elements.map((e) => e.currentSrc)).size
    })
    assert.equal(firstCount, 5)
    await button('다음 사진').click()
    await loaded('lava-02')
    await button('이전 사진').click()
    await loaded('lava-01')
    await button('반대편에 놓기').click()
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: out + '/guide.png' })
    await button('관찰 메모와 출처').click()
    const details = await page.locator('.guide-details').innerText()
    assert.ok(details.includes(catalog.photos[0].file) && details.includes(catalog.photos[0].author))
    await button('관찰 메모와 출처').click()
    await page.getByLabel('사진 주제').selectOption('1')
    await loaded('river-01')
    await button('사진 확대').click()
    await page.locator('.guide.wide').waitFor()
    await button('작게 보기').click()
    const pinned = await capture(out + '/pinned.png')
    const overlay = compare(start, pinned)
    console.log('guide excluded from PNG', overlay)
    await button('속성 (I)').click()
    await button('환경').click()
    await slider('이끼 피복').fill('0.48')
    await slider('젖음').fill('0.91')
    await slider('태양 고도').fill('13')
    await slider('방위각').fill('62')
    await slider('안개층 고도').fill('182')
    await slider('안개층 반폭').fill('114')
    await slider('안개 소멸 계수').fill('1.75')
    await slider('흐름 속도').fill('0.92')
    await slider('부유물 소멸 계수').fill('0.19')
    await page.getByLabel('사진 주제').selectOption('6')
    await loaded('mist-01')
    await button('지표 추적').click()
    assert.equal(await button('지표 추적').getAttribute('aria-pressed'), 'true')
    await button('사진과 시점 저장').click()
    await page.getByRole('option', { name: /MIST-01/ }).waitFor({ state: 'attached' })
    await page.getByLabel('사진과 연결한 시점').selectOption('braids')
    await loaded('river-01')
    assert.equal(await button('지표 추적').getAttribute('aria-pressed'), 'false')
    await page.waitForFunction(() => document.querySelector('#frame-number').value === '480')
    await page.getByLabel('사진과 연결한 시점').selectOption('view-1')
    await loaded('mist-01')
    await page.waitForFunction(() => document.querySelector('#frame-number').value === '0')
    await page.screenshot({ path: out + '/compare.png' })
    await page.keyboard.press('Escape')
    await page.locator('.guide').waitFor({ state: 'detached' })
    await button('속성 닫기').click()
    await page.waitForFunction(() => document.querySelector('canvas').width === 1152)
    const ground = await capture(out + '/ground-studio.png')
    await page.locator('canvas').focus()
    await page.keyboard.press('j')
    await page.waitForFunction(() => document.activeElement?.id === 'frame-number')
    await page.locator('#frame-number').fill('192')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('#frame-number').value === '192')
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, saved)
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const doc = JSON.parse(await readFile(saved, 'utf8'))
    assert.deepEqual(
      [doc.terrain.cover, doc.terrain.wetness, doc.environment.elevation, doc.environment.azimuth],
      [0.48, 0.91, 13, 62],
    )
    assert.deepEqual(doc.terrain.elevation, original.terrain.elevation)
    assert.deepEqual(doc.environment.mist, { height: 182, radius: 114, density: 1.75 })
    assert.equal(doc.water.current.speed, 0.92)
    assert.equal(doc.water.sediment.density, 0.19)
    const { eye, target, fov } = doc.bookmarks.at(-1)
    const startPose = original.camera[0]
    assert.equal(eye[0], startPose.eye[0])
    assert.equal(eye[2], startPose.eye[2])
    assert.ok(eye[1] < startPose.eye[1] - 1)
    assert.equal(fov, startPose.fov)
    for (let k = 0; k < 3; k++)
      assert.ok(Math.abs(target[k] - eye[k] - startPose.target[k] + startPose.eye[k]) < 1e-6)
    assert.deepEqual(doc.bookmarks.at(-1), {
      eye,
      target,
      fov,
      id: 'view-1',
      label: 'MIST-01 · 1',
      frame: 0,
      reference: 'mist-01',
    })
    const state = await page.evaluate(() => ({
      urls: performance
        .getEntriesByType('resource')
        .filter((r) => /^https?:/.test(r.name))
        .map((r) => r.name),
      same: document.querySelector('canvas')?.isConnected,
    }))
    assert.deepEqual(state, { urls: [], same: true })
    const reference = await capture(out + '/studio.png', true)
    return { reference, overlay, firstCount, ground }
  },
)
const player = await desktop(
  ['--player', '--open=' + saved, '--bookmark=view-1', '--gate'],
  async ({ page, capture, size }) => {
    page.setDefaultTimeout(90000)
    await size(1152, 750)
    await page.waitForFunction(
      () => document.title.endsWith('Krossá Highlands') || !document.querySelector('#error')?.hidden,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    const urls = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name))
    assert.ok(!urls.some((url) => /FieldGuide|\/[a-z]+-\d\d-.*\.jpg$/.test(url)))
    await page.waitForFunction(() => document.querySelector('canvas').width === 1152)
    const ground = await capture(out + '/ground-player.png')
    await page.keyboard.press('i')
    await page.locator('#hud').filter({ hasText: '#0' }).waitFor()
    await page.keyboard.press('j')
    await page.locator('form input').fill('192')
    await page.keyboard.press('Enter')
    await page.locator('#hud').filter({ hasText: '#192' }).waitFor()
    const reference = await capture(out + '/player.png', true)
    return { ground, reference }
  },
)
assert.equal(archive, digest(await readFile(asar)))
const result = {
  archive,
  photos: catalog.photos.length,
  decodedOnFirstOpen: studio.firstCount,
  overlay: studio.overlay,
  frame: 192,
  studio: digest(studio.reference),
  player: digest(player.reference),
  bookmark: compare(studio.ground, player.ground),
  difference: compare(studio.reference, player.reference),
}
await writeFile(out + '/results.json', JSON.stringify(result, null, 2) + '\n')
console.log(result)
