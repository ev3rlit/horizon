// Packaged Studio -> authored terrain, locked camera, local file -> packaged Player.
// Exercise a single canvas for both regions. Do not depend on the development server.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { desktop, packagedHash, shortcut } from './desktop.mjs'
import { compare, measureRGB } from './pixels.mjs'
import { parseWorld, trailGuide } from 'astra-engine/core'

const out = process.env.OUT ?? 'artifacts/range-desktop'
await mkdir(out, { recursive: true })
const saved = resolve(out, '암릉과 낮은 해.json')
await rm(saved, { force: true })
const [moor, sand] = await Promise.all(
  ['06-skye', '07-wadi-rum'].map(async (id) =>
    parseWorld(await readFile('worlds/' + id + '.json', 'utf8')),
  ),
)
process.env.ASTRA_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const shared = ['--gate', ...(process.env.GL === '1' ? ['--webgl'] : [])]
const hash = (b) => createHash('sha256').update(b).digest('hex')
const width = 1440
const inspect = async ({ page, app, size }) => {
  page.setDefaultTimeout(120000)
  await size(width, 920)
  const flags = await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    const { sandbox, contextIsolation, nodeIntegration } = wc.getLastWebPreferences()
    return { sandbox, contextIsolation, nodeIntegration }
  })
  assert.deepEqual(flags, { sandbox: true, contextIsolation: true, nodeIntegration: false })
  return packagedHash(app)
}
const studio = await desktop(['--world=06-skye.json', '--bookmark=pass', ...shared], async (args) => {
  const { app, page, capture } = args
  const asar = await inspect(args)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const surface = page.locator('#surface > canvas')
  const key = async (k) => {
    await surface.focus()
    await page.keyboard.press(k)
  }
  const ready = async (w) => {
    await button('월드 선택').filter({ hasText: w.name }).waitFor()
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.waitForFunction(
      (px) => document.querySelector('#surface > canvas')?.width === px,
      Math.round(width * w.render.resolution),
    )
    assert.equal(await page.getByRole('alert').count(), 0)
  }
  await ready(moor)
  await page.evaluate(() => {
    window.firstCanvas = document.querySelector('#surface > canvas')
  })
  const checkPhoto = async (w, id) => {
    const mark = w.bookmarks.find((m) => m.id === id)
    await button('지형 참고 사진').click()
    const image = page.locator('.guide-image img')
    await image.waitFor()
    await image.evaluate((e) => e.decode())
    assert.equal(await image.getAttribute('data-serial'), mark.reference)
    const links = page.getByLabel('사진과 연결한 시점')
    assert.equal(await links.locator('option').count(), w.bookmarks.length + 1)
    await page.screenshot({ path: out + '/' + id + '-guide.png' })
    await button('지형 참고 사진').click()
  }
  await checkPhoto(moor, 'pass')
  const pass = await capture(out + '/pass.png')
  const map = page.locator('.terrain-map')
  const mapReady = async () => {
    await page.waitForFunction(() => document.querySelector('.map-square')?.disabled === false)
    assert.equal(await page.getByRole('alert').count(), 0)
  }
  const leg = page.getByLabel('길 위 거리', { exact: true })
  const toggle = button('길 따라 이동')
  await key('m')
  await mapReady()
  assert.equal(await map.locator('.outcrop-shape').count(), moor.terrain.elevation.outcrops.length)
  const expected = trailGuide(moor.terrain.elevation.trail)
  assert.ok(Math.abs(Number(await leg.getAttribute('max')) - expected.length) < 1e-6)
  await leg.fill('189')
  await toggle.filter({ hasText: '→ 189 m' }).waitFor()
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  const forward = await capture(out + '/forward.png')
  await key('Shift+l')
  await toggle.filter({ hasText: '← 189 m' }).waitFor()
  const reverse = await capture(out + '/reverse.png')
  assert.ok(measureRGB(forward, reverse).mean > 8)
  await button('출발').click()
  assert.equal(Number(await leg.inputValue()), 0)
  await button('도착').click()
  assert.ok(Math.abs(Number(await leg.inputValue()) - expected.length) < 0.11)
  await key('l')
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  assert.equal(await button('지표 추적').getAttribute('aria-pressed'), 'true')
  await key('f')
  await key('m')
  await map.waitFor({ state: 'hidden' })
  console.log('Skye · linked photo · reverse · endpoints')
  await button('월드 선택').click()
  await page.locator('nav').getByRole('button', { name: sand.name, exact: true }).click()
  await ready(sand)
  assert.ok(
    await page.evaluate(() => window.firstCanvas === document.querySelector('#surface > canvas')),
  )
  await checkPhoto(sand, 'gate')
  await key('r')
  const original = await capture(out + '/gate.png')
  await key('l')
  await key('m')
  await mapReady()
  await leg.fill('134')
  await toggle.filter({ hasText: '→ 134 m' }).waitFor()
  const before = await capture(out + '/floor.png')
  await page.screenshot({ path: out + '/map.png' })
  const forms = map.locator('.outcrop-tool')
  await forms.locator('summary').click()
  const n = sand.terrain.elevation.outcrops.length
  const count = async (n) => {
    await page.waitForFunction((n) => document.querySelectorAll('.outcrop-shape').length === n, n)
    await mapReady()
  }
  await count(n)
  const overflow = await map.evaluate((el) => el.scrollWidth - el.clientWidth)
  assert.ok(overflow < 2, 'panel overflows by ' + overflow)
  await button('여기에 암릉 추가').click()
  await count(n + 1)
  const select = page.getByLabel('편집할 암릉')
  assert.equal(await select.inputValue(), 'crag-1')
  await button('이 암릉 삭제').click()
  await count(n)
  await key(shortcut + 'z')
  await count(n + 1)
  await key(shortcut + 'Shift+z')
  await count(n)
  await select.selectOption('bastion')
  const height = page.getByLabel('암릉 높이', { exact: true })
  await height.fill('23')
  await height.press('Enter')
  await map.getByText('bastion · 23 m', { exact: true }).waitFor({ state: 'attached' })
  await mapReady()
  await forms.scrollIntoViewIfNeeded()
  await page.screenshot({ path: out + '/formation.png' })
  await key('m')
  await map.waitFor({ state: 'hidden' })
  await key('i')
  await button('환경').click()
  const elevation = page.getByLabel('태양 고도', { exact: true })
  await elevation.fill('18')
  await button('속성 닫기').click()
  await ready(sand)
  await key('b')
  await button('속성 닫기').click()
  await ready(sand)
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, saved)
  await key(shortcut + 's')
  await page.getByText('월드 저장 완료').waitFor()
  const data = parseWorld(await readFile(saved, 'utf8'))
  const mark = data.bookmarks.pop()
  assert.equal(mark.id, 'view-1')
  const desired = structuredClone(sand)
  desired.terrain.elevation.outcrops.find((f) => f.id === 'bastion').rise = 23
  desired.environment.elevation = 18
  assert.deepEqual(data, desired)
  const result = await capture(out + '/edited.png')
  const delta = measureRGB(before, result)
  assert.ok(delta.mean > 1)
  assert.ok(
    await page.evaluate(() => window.firstCanvas === document.querySelector('#surface > canvas')),
  )
  console.log('Wadi Rum · same canvas · edit · undo/redo · light · bookmark · save')
  return {
    asar,
    pass: hash(pass),
    gate: hash(original),
    forward: hash(forward),
    reverse: hash(reverse),
    length: expected.length,
    overflow,
    mark,
    delta,
    result,
  }
})
const player = await desktop(
  ['--player', '--open=' + saved, '--bookmark=view-1', ...shared],
  async (args) => {
    const { page, capture } = args
    const asar = await inspect(args)
    assert.equal(asar, studio.asar)
    await page.waitForFunction(
      (name) => document.title.endsWith(name) || !document.querySelector('#error')?.hidden,
      sand.name,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await page.waitForFunction(
      (px) => document.querySelector('canvas')?.width === px,
      width * sand.render.resolution,
    )
    assert.equal(await page.locator('header,aside,footer').count(), 0)
    return capture(out + '/player.png')
  },
)
const { result, ...report } = studio
Object.assign(report, {
  studio: hash(result),
  player: hash(player),
  comparison: compare(result, player),
})
await writeFile(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
console.log('Player', report.comparison)
