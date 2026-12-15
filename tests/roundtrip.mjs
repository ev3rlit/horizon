import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { asar, desktop, shortcut } from './desktop.mjs'
import { compare } from './pixels.mjs'

const out = process.env.OUT ?? 'artifacts/roundtrip'
await mkdir(out, { recursive: true })
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')
const initial = hash(await readFile(asar))
const file = resolve(out, '추가 월드.json')
const saved = resolve(out, '편집 완료.json')
await rm(saved, { force: true })
const w = JSON.parse(await readFile('worlds/02-solace.json', 'utf8'))
w.name = '해무 분지'
w.seed = 1071
w.terrain.relief = 1320
w.architecture.features.find((f) => f.id === 'row').repeat.count = 5
w.render.terrainCells = 224
w.render.resolution = 0.75
await writeFile(file, JSON.stringify(w, null, 2) + '\n')

const studio = await desktop(
  ['--world=01-boreal.json', '--gate'],
  async ({ app, page, size, capture }) => {
    await size(1200, 740)
    const canvas = page.locator('canvas')
    const button = (name) => page.getByRole('button', { name, exact: true })
    const num = (name) => page.getByRole('spinbutton', { name, exact: true })
    const slider = (name) => page.getByRole('slider', { name, exact: true })
    const wait = async (name) => {
      await button('월드 선택').filter({ hasText: name }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('alert').count(), 0)
    }
    async function enter(name, value) {
      const field = num(name)
      await field.fill(String(value))
      await field.press('Enter')
    }
    const frame = async (value) => {
      await page.keyboard.press('j')
      await page.waitForFunction(() => document.activeElement?.id === 'frame-number')
      await enter('프레임', value)
      await page.waitForFunction(
        (v) => document.querySelector('#frame-number').value === String(v),
        value,
      )
    }
    const open = async (path) => {
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
      }, path)
      await page.keyboard.press(shortcut + 'o')
      await wait(w.name)
    }
    await wait('Boreal Reach')
    const box = await canvas.boundingBox()
    assert.ok(Math.abs(box.width / box.height - 2.4) < 0.01)
    await page.evaluate(() => {
      window.initial = document.querySelector('canvas')
    })
    // Click a span at known normalized view coordinates. The selected object
    // is the generator ID of the actual instanced draw, not the section index.
    await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.66)
    await page.getByLabel('생성기 선택').waitFor({ timeout: 8000 })
    assert.equal(await page.getByLabel('생성기 선택').inputValue(), 'causeway')
    await open(file)
    console.log('opened unbundled file', w.name)
    await page.getByLabel('생성기 선택').selectOption('row')
    await enter('높이', 1170)
    await enter('간격', 960)
    await enter('시드', 1087)
    await enter('지형 분할', 192)
    await page.getByText('월드 변경 적용', { exact: true }).waitFor()
    await wait(w.name)
    assert.equal(await num('간격').inputValue(), '960')
    await page.screenshot({ path: out + '/selection.png' })
    await button('환경').click()
    await slider('태양 고도').fill('18')
    await page.keyboard.press(shortcut + 'z')
    await page.waitForFunction(() => document.querySelector('[aria-label="태양 고도"]').value === '10')
    await page.keyboard.press(shortcut + 'Shift+z')
    await page.waitForFunction(() => document.querySelector('[aria-label="태양 고도"]').value === '18')
    await slider('방위각').fill('27')
    await page.getByText('렌더 패스', { exact: true }).click()
    const air = page.getByRole('checkbox', { name: '고도와 거리 안개' })
    assert.equal(await page.getByRole('checkbox', { name: '수면 반사' }).count(), 0)
    for (const enabled of [false, true]) {
      await air.click()
      await page.waitForFunction(
        (on) => document.querySelector('[aria-label="고도와 거리 안개"]')?.checked === on,
        enabled,
      )
      await wait(w.name)
    }
    await frame(240)
    await button('카메라').click()
    await slider('수직 화각').fill('61')
    await button('근접').click()
    assert.equal(await num('이동 속도').inputValue(), '1')
    await button('횡단').click()
    assert.equal(await num('이동 속도').inputValue(), '2000')
    await button('비행').click()
    await canvas.dispatchEvent('wheel', { deltaY: 100 })
    await page.getByText('자유 카메라').first().waitFor()
    const coordinates = page.locator('.xyz')
    const start = await coordinates.innerText()
    await page.keyboard.down('w')
    try {
      await page.waitForFunction((p) => document.querySelector('.xyz').innerText !== p, start)
    } finally {
      await page.keyboard.up('w')
    }
    // Live translation depends on display cadence. Return to the authored
    // key and apply a fixed mouse drag so repeated saves are comparable.
    await frame(239)
    await frame(240)
    await page.getByText('경로 카메라').first().waitFor()
    const view = await canvas.boundingBox()
    const center = [Math.round(view.x + 0.5 * view.width), Math.round(view.y + 0.5 * view.height)]
    await page.mouse.move(...center)
    await page.mouse.down()
    await page.mouse.move(center[0] - 18, center[1] + 6)
    await page.mouse.up()
    await page.getByText('자유 카메라').first().waitFor()
    await canvas.dispatchEvent('wheel', { deltaY: 100 })
    await page.waitForFunction(() => document.querySelector('[aria-label="수직 화각"]')?.value === '63')
    await button('키 저장').click()
    await page.keyboard.press('b')
    const savedView = page.locator('.mark button[title="view-1"]')
    await savedView.waitFor()
    assert.equal(await page.locator('.mark').count(), w.bookmarks.length + 1)
    await page.keyboard.press('r')
    await savedView.click()
    assert.equal(await num('프레임').inputValue(), '240')
    assert.equal(await slider('수직 화각').inputValue(), '63')
    await page.screenshot({ path: out + '/bookmark.png' })
    await frame(240)
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, saved)
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const edited = JSON.parse(await readFile(saved, 'utf8'))
    const row = edited.architecture.features.find((f) => f.id === 'row')
    assert.deepEqual(
      [edited.seed, row.height, row.repeat.spacing, row.repeat.count],
      [1087, 1170, 960, 5],
    )
    assert.deepEqual([edited.environment.azimuth, edited.environment.elevation], [27, 18])
    assert.equal(edited.render.passes.atmosphere, true)
    assert.equal(edited.render.terrainCells, 192)
    const key = edited.camera.find((k) => k.at === 10)
    assert.equal(key.fov, 63)
    const mark = edited.bookmarks.at(-1)
    assert.deepEqual(
      edited.bookmarks.slice(0, -1).map((b) => b.id),
      w.bookmarks.map((b) => b.id),
    )
    assert.equal(mark.id, 'view-1')
    assert.equal(mark.label, '시점 1')
    assert.equal(mark.frame, 240)
    assert.deepEqual(mark.eye, key.eye)
    assert.deepEqual(mark.target, key.target)
    assert.equal(mark.fov, key.fov)
    console.log('saved', edited.seed, mark)
    await button('속성 닫기').click()
    await button('월드 선택').click()
    await button('Boreal Reach').click()
    await wait('Boreal Reach')
    await open(saved)
    console.log('reopened edited document')
    await frame(240)
    await page.waitForFunction(() => document.querySelector('.time').textContent.includes('00:10:00'))
    assert.ok(await page.evaluate(() => window.initial === document.querySelector('canvas')))
    // Use H to match the Player viewport dimensions. Reference output must
    // already match with all Studio controls visible.
    console.log('capturing #240')
    const reference = await capture(out + '/studio-reference.png', true)
    await page.keyboard.press('h')
    await page.locator('header').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('canvas').width === 900)
    const preview = await capture(out + '/studio.png')
    return { reference, preview }
  },
)
const player = await desktop(
  ['--player', '--open=' + saved, '--frame=240', '--gate'],
  async ({ page, size, capture }) => {
    await size(1200, 740)
    await page.waitForFunction((name) => document.title.endsWith(name), w.name)
    await page.keyboard.press('i')
    await page.locator('#hud').filter({ hasText: '#240' }).waitFor()
    const hud = await page.locator('#hud').innerText()
    console.log(hud)
    const reference = await capture(out + '/player-reference.png', true)
    const preview = await capture(out + '/player.png')
    // Recall the shipped poses in order before the user's new one.
    for (const label of [...w.bookmarks.map((b) => b.label), '시점 1']) {
      await page.keyboard.press('b')
      await page.locator('#notice').filter({ hasText: label }).waitFor()
    }
    const bookmark = await capture(out + '/player-mark.png')
    return { reference, preview, bookmark, hud }
  },
)
const stats = {
  hash: initial,
  worldHash: hash(await readFile(saved)),
  studioHash: hash(studio.reference),
  playerHash: hash(player.reference),
  rehearsal: JSON.parse(await readFile(saved, 'utf8')).bookmarks.at(-1),
  reference: compare(studio.reference, player.reference),
  preview: compare(studio.preview, player.preview),
  bookmark: compare(player.preview, player.bookmark),
  hud: player.hud.split('\n'),
}
assert.equal(stats.reference.width, 2592)
assert.equal(stats.reference.height, 1080)
assert.equal(stats.preview.width, 900)
assert.equal(stats.preview.height, 375)
assert.equal(initial, hash(await readFile(asar)))
console.log(stats)
await writeFile(out + '/results.json', JSON.stringify(stats, null, 2) + '\n')
