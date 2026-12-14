import { mkdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, shortcut } from './desktop.mjs'
import { compare, measureRGB } from './pixels.mjs'

// Exercise real controls and Electron's PNG and document paths inside the ASAR.
const out = process.env.OUT ?? 'artifacts/sand-studio'
await mkdir(out, { recursive: true })
const file = resolve(out, '사막 편집.json')
await rm(file, { force: true })
await desktop(
  [
    '--world=08-namib.json',
    '--bookmark=ripples',
    '--gate',
    ...(process.env.GL === '1' ? ['--webgl'] : []),
  ],
  async ({ app, page, capture, size }) => {
    page.setDefaultTimeout(45000)
    await size(1440, 920)
    const surface = page.locator('#surface > canvas')
    const label = (name) => page.getByLabel(name, { exact: true })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const key = async (k) => {
      await surface.focus()
      await page.keyboard.press(k)
    }
    const png = (id, reference = false) => capture(out + '/' + id + '.png', reference)
    const ready = async (name) => {
      await button('월드 선택').filter({ hasText: name }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('alert').count(), 0)
    }
    const panel = async (name) => {
      if (!(await button('속성 닫기').isVisible())) await key('i')
      await button(name).click()
    }
    const settle = () =>
      page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
    const mask = label('모래 마스크')
    await ready('Namib Sand Sea')
    await panel('환경')
    await settle()
    const beauty = await png('original')
    const full = await png('full', true)
    const strength = label('모래결 강도')
    const first = await strength.inputValue()
    await strength.fill('0')
    assert.equal(await strength.inputValue(), '0')
    assert.ok(measureRGB(beauty, await png('smooth')).max > 5)
    await key(shortcut + 'z')
    await page.getByText('실행 취소', { exact: true }).waitFor()
    assert.equal(await strength.inputValue(), first)
    compare(beauty, await png('restored'))
    await mask.selectOption('wind')
    await mask.scrollIntoViewIfNeeded()
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await settle()
    await page.getByRole('group', { name: '모래 범례' }).getByText('모래결').waitFor()
    await page.screenshot({ path: out + '/wind.png' })
    compare(beauty, await png('masked-preview'))
    compare(full, await png('masked-reference', true))
    assert.equal(await mask.inputValue(), 'wind')
    await page.screenshot({ path: out + '/restored-display.png' })
    await label('모래결 간격').fill('0.27')
    await label('퇴적 강도').fill('0.36')
    await label('모래 비산').fill('0.54')
    await label('풍속').fill('-9')
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, file)
    await key(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const saved = JSON.parse(await readFile(file, 'utf8'))
    const expected = JSON.parse(await readFile('worlds/08-namib.json', 'utf8'))
    expected.environment.wind = -9
    Object.assign(expected.terrain.elevation.dunes.transport, {
      rippleSpacing: 0.27,
      deposition: 0.36,
      saltation: 0.54,
    })
    assert.deepEqual(saved, expected)
    console.log('Namib · live sliders · undo · preview and reference exports · saved JSON')
    await button('속성 닫기').click()
    await button('월드 선택').click()
    const wadi = JSON.parse(await readFile('worlds/07-wadi-rum.json', 'utf8'))
    await page.locator('nav').getByRole('button', { name: wadi.name, exact: true }).click()
    await ready(wadi.name)
    await panel('카메라')
    await page.locator('button[title=transport]').click()
    await panel('환경')
    assert.equal(await mask.inputValue(), '')
    const volume = label('지형 이동량')
    assert.match(await volume.innerText(), /침식 [1-9][\s\S]*퇴적 [1-9]/)
    await mask.selectOption('bed')
    await mask.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await settle()
    await page.screenshot({ path: out + '/bed.png' })
    assert.ok(await page.locator('aside').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await panel('생성')
    const bank = label('암벽 뒤 퇴적 높이')
    await bank.fill('0')
    await bank.press('Enter')
    await png('zero-bank')
    await panel('환경')
    await volume.filter({ hasText: '침식 0.0 m³' }).waitFor()
    await key(shortcut + 'z')
    await volume.filter({ hasText: /침식 [1-9]/ }).waitFor()
    await button('속성 닫기').click()
    await key('m')
    await page
      .locator('.map-probe')
      .getByText(/모래 Δ/)
      .waitFor()
    await page.locator('.map-wind').filter({ hasText: '124°' }).waitFor()
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: out + '/map.png' })
    assert.ok(await page.locator('.terrain-map').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await key('m')
    await button('모래 마스크 닫기').click()
    await panel('환경')
    assert.equal(await mask.inputValue(), '')
    assert.equal(await page.getByRole('alert').count(), 0)
    console.log('Wadi Rum · inspection reset · deposited volume · mesh update + undo · map probe')
  },
)
