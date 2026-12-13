// Deliberately run on the slow software adapter. No frame-rate emulation,
// performance hooks or fabricated timestamps in this packaged-host check.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { desktop, packagedHash } from './desktop.mjs'
import { measureRGB } from './pixels.mjs'
const out = process.env.OUT ?? 'artifacts/navigation'
assert.equal(process.env.SOFTWARE_GPU, '1', 'This regression needs the software device.')
process.env.ASTRA_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
await mkdir(out, { recursive: true })
const test = await desktop(
  ['--player', '--paused', '--gate', '--auto-resolution', '--world=06-skye.json'],
  async ({ page, app, size, capture }) => {
    page.setDefaultTimeout(110000)
    const asar = await packagedHash(app)
    await size(1440, 900)
    const hud = page.locator('#hud')
    const at = async (width) =>
      page.waitForFunction((width) => document.querySelector('canvas').width === width, width)
    const screen = (label) => page.screenshot({ path: join(out, label + '.png') })
    await page.waitForFunction(
      () => document.title.includes('스카이') || !document.querySelector('#error')?.hidden,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await at(1080)
    await page.keyboard.press('i')
    await hud.filter({ hasText: '자동 해상도 · 설정 0.75×' }).waitFor()
    await page.keyboard.press('l')
    await hud.filter({ hasText: '지표 추적 1.70 m' }).waitFor()
    const initial = await capture(join(out, 'pause.png'))
    await page.keyboard.down('w')
    let moving, saved
    try {
      await hud.filter({ hasText: '자동 해상도 · 이동 중 0.50×' }).waitFor()
      await at(720)
      moving = await hud.innerText()
      await screen('moving')
      const png = PNG.sync.read(await capture(join(out, 'moving-capture.png')))
      saved = [png.width, png.height]
      assert.deepEqual(saved, [1080, 450])
      await at(720)
    } finally {
      await page.keyboard.up('w')
    }
    await hud.filter({ hasText: '자동 해상도 · 설정 0.75×' }).waitFor()
    await at(1080)
    const restored = await hud.innerText()
    const final = await capture(join(out, 'arrival.png'))
    const delta = measureRGB(initial, final)
    assert.ok(delta.mean > 1)
    await page.keyboard.press('v')
    await page.waitForFunction(() => !document.querySelector('#hud').innerText.includes('자동 해상도'))
    const disabled = await hud.innerText()
    await page.keyboard.press('v')
    await hud.filter({ hasText: '자동 해상도' }).waitFor()
    await at(1080)
    return { asar, moving, saved, restored, disabled, delta }
  },
)
const studio = await desktop(
  ['--paused', '--gate', '--world=07-wadi-rum.json'],
  async ({ page, size, app }) => {
    await size(1440, 900)
    await page
      .getByRole('button', { name: '월드 선택', exact: true })
      .filter({ hasText: '와디럼' })
      .waitFor()
    await page.locator('.loading').waitFor({ state: 'hidden' })
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('속성 (I)').click()
    await button('환경').click()
    const checkbox = page.getByRole('checkbox', { name: '이동 중 자동 해상도', exact: true })
    assert.equal(await checkbox.isChecked(), false)
    await checkbox.check()
    await page.getByRole('checkbox', { name: '이동 중 자동 해상도', checked: true }).waitFor()
    await page.keyboard.press('v')
    assert.equal(await checkbox.isChecked(), false)
    const value = await page.getByRole('slider', { name: '렌더 배율', exact: true }).inputValue()
    assert.equal(Number(value), 0.75)
    assert.equal(await packagedHash(app), test.asar)
    return { checked: false, value }
  },
)
await writeFile(join(out, 'results.json'), JSON.stringify({ ...test, studio }, null, 2) + '\n')
console.log(test.saved, 'captured at the document scale during movement, then returned to', studio.value)
