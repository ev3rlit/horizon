import { launch } from './launch.mjs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const output = process.env.OUT ?? 'artifacts/player'
await mkdir(output, { recursive: true })
const doc = JSON.parse(await readFile('worlds/01-boreal.json', 'utf8'))
doc.name = '외부 테스트'
doc.seed++
// End at 720.72 ticks. The final timecode, Studio and Player should all
// admit frame 721, clamped to the final fractional key.
doc.camera.at(-1).at = 30.03
Object.assign(doc.render, { terrainCells: 128, resolution: 0.5, bloom: 0 })
const path = resolve(output, '추가 월드.json')
await writeFile(path, JSON.stringify(doc))
const app = await launch([
  `artifacts/${name}-${version}.asar`,
  '--player',
  '--world=00-rime.json',
  '--frame=240',
])
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(90000)
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|shader error|GL_INVALID/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 600))
  const ready = async (name) => {
    await page.waitForFunction(
      (name) => document.title.endsWith(' · ' + name) || !document.querySelector('#error')?.hidden,
      name,
    )
    assert.equal(await page.locator('#error').innerText(), '')
  }
  await ready('Rime Valley')
  const security = await app.evaluate(({ BrowserWindow }) => {
    const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return [prefs.sandbox, prefs.contextIsolation, prefs.nodeIntegration]
  })
  assert.deepEqual(security, [true, true, false])
  const entry = await page.evaluate(() => {
    window.initial = document.querySelector('canvas')
    return {
      node: typeof window.require,
      methods: Object.keys(window.astra),
      loaded: performance.getEntriesByType('resource').map((r) => r.name),
    }
  })
  assert.equal(entry.node, 'undefined')
  assert.ok(!entry.loaded.some((x) => /\/studio-|react(-dom)?\./.test(x)))
  assert.equal(await page.locator('aside,footer,header').count(), 0)
  await page.keyboard.press('i')
  const hud = page.locator('#hud')
  await hud.filter({ hasText: '#240' }).waitFor()
  console.log(await hud.innerText())
  await page.screenshot({ path: output + '/metrics.png' })
  await page.keyboard.press('n')
  await ready('Boreal Reach')
  await page.keyboard.press('n')
  await ready('Solace Basin')
  await page.keyboard.press('n')
  await ready('Krossá Highlands')
  await page.screenshot({ path: output + '/terrain.png' })
  const corrupt = JSON.parse(await readFile('worlds/03-krossa.json', 'utf8'))
  corrupt.terrain.elevation.id = 'MissingTile'
  await page.locator('#open').setInputFiles({
    name: 'missing.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(corrupt)),
  })
  await page.locator('#error').waitFor()
  assert.match(await page.locator('#error').innerText(), /MissingTile/)
  assert.ok((await page.title()).endsWith('Krossá Highlands'))
  await page.keyboard.press('Escape')
  await hud.waitFor({ state: 'hidden' })
  await page.keyboard.press('i')
  await page.keyboard.press('j')
  await page.locator('form input').fill('168')
  await page.keyboard.press('Enter')
  await hud.filter({ hasText: '#168' }).waitFor()
  await page.keyboard.press('n')
  await ready('Stokksnes')
  await page.screenshot({ path: output + '/shore.png' })
  await page.keyboard.press('t')
  await hud.filter({ hasText: '지표 추적 1.70 m · 3 m/s' }).waitFor()
  await page.keyboard.press('t')
  await page.waitForFunction(() => !document.querySelector('#hud').innerText.includes('지표 추적'))
  await page.keyboard.press('f')
  await page.keyboard.press('n')
  await ready('Landmannalaugar')
  await page.screenshot({ path: output + '/highlands.png' })
  for (const id of ['06-skye', '07-wadi-rum']) {
    const range = JSON.parse(await readFile('worlds/' + id + '.json', 'utf8'))
    await page.keyboard.press('n')
    await ready(range.name)
    await page.keyboard.press('l')
    await hud.filter({ hasText: '지표 추적 1.70 m' }).waitFor()
    await page.screenshot({ path: output + '/' + id + '-walk.png' })
    await page.keyboard.press('Shift+l')
    await page.keyboard.press('f')
    await page.waitForFunction(() => !document.querySelector('#hud').innerText.includes('지표 추적'))
  }
  await page.keyboard.press('n')
  await ready('Namib Sand Sea')
  await page.screenshot({ path: output + '/namib.png' })
  await page.keyboard.press('0')
  await ready(JSON.parse(await readFile('worlds/09-black-mountains.json', 'utf8')).name)
  await page.screenshot({ path: output + '/black-mountains.png' })
  assert.ok(await page.evaluate(() => window.initial === document.querySelector('canvas')))
  assert.equal(
    await page.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .filter(({ name }) =>
            /FieldGuide|\/(?:lava|shore|river|fold|moor|wadi|crag|windward)-\d\d/i.test(name),
          ).length,
    ),
    0,
  )
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, path)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+o' : 'Control+o')
  await ready(doc.name)
  await page.keyboard.press('j')
  const last = page.locator('form input')
  assert.equal(await last.getAttribute('max'), '721', 'Player and Studio disagree on the final frame')
  await last.fill('721')
  await page.keyboard.press('Enter')
  await hud.filter({ hasText: '#721' }).waitFor()
  await page
    .locator('#open')
    .setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await page.locator('#error').waitFor()
  assert.ok((await page.title()).endsWith(doc.name))
  await page.keyboard.press('Escape')
  await page.keyboard.press('f')
  await page.keyboard.down('w')
  await page.waitForTimeout(250)
  await page.keyboard.up('w')
  await page.keyboard.press('h')
  await page.screenshot({ path: output + '/external.png' })
  assert.ok(await page.evaluate(() => window.initial === document.querySelector('canvas')))
  assert.deepEqual(errors, [])
  console.log(
    'PASS packaged Player, sandbox, no Studio entry, ten worlds, exact seek, native open, bad data recovery',
  )
} finally {
  await app.close()
}
