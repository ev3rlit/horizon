// Exercise the packaged UI, real worker and PNG path, including a terrain
// change that puts the unadjusted camera below the new bed.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { desktop, shortcut } from './desktop.mjs'
import { compare, measureRGB } from './pixels.mjs'

const out = process.env.OUT ?? 'artifacts/mountain-studio'
await mkdir(out, { recursive: true })
const initial = JSON.parse(await readFile('worlds/09-black-mountains.json', 'utf8'))
const gl = process.env.GL === '1'
await desktop(
  ['--world=09-black-mountains.json', '--bookmark=screeField', '--gate', ...(gl ? ['--webgl'] : [])],
  async ({ app, page, capture, size }) => {
    page.setDefaultTimeout(45000)
    await size(1440, 920)
    const canvas = page.locator('#surface > canvas')
    const button = (name) => page.getByRole('button', { name, exact: true })
    const label = (name) => page.getByLabel(name, { exact: true })
    const key = async (value) => {
      await canvas.focus()
      await page.keyboard.press(value)
    }
    const frame = async () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
    const ready = async () => {
      await button('월드 선택').filter({ hasText: initial.name }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('alert').count(), 0)
    }
    const png = (id) => capture(out + '/' + id + '.png')
    const shot = async (id) => {
      await page.locator('.notice').waitFor({ state: 'hidden' })
      await frame()
      await page.screenshot({ path: out + '/' + id + '.png' })
    }
    const save = async (id) => {
      const file = resolve(out, id + '.json')
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
      }, file)
      await key(shortcut + 's')
      await page.getByText('월드 저장 완료').waitFor()
      return JSON.parse(await readFile(file, 'utf8'))
    }
    await ready()
    if (!(await button('속성 닫기').isVisible())) await key('i')
    await button('환경').click()
    const clean = await png('clean')
    const contrast = label('재질 경계')
    await contrast.fill('0')
    await frame()
    assert.ok(measureRGB(clean, await png('no-contrast')).max > 8)
    await key(shortcut + 'z')
    await page.getByText('실행 취소', { exact: true }).waitFor()
    compare(clean, await png('restored'))
    const select = label('산지 진단')
    const legend = page.getByRole('group', { name: '산지 범례' })
    await page.getByText('침식과 퇴적 부피', { exact: true }).click()
    const volume = page.locator('.mineral-budget')
    assert.match(await volume.innerText(), /함몰지 잔류/)
    assert.match(await volume.innerText(), /경계 유출/)
    const values = await volume.locator('b').allTextContents()
    const [removed, ...parts] = values.map((v) => Number(v.split(' ')[0].replaceAll(',', '')))
    assert.ok(removed > 0 && Math.abs(removed - parts.reduce((a, b) => a + b, 0)) < 3)
    for (const [mask, text] of [
      ['materials', '마른땅'],
      ['relief', '단색 지형'],
      ['sediment', '침식'],
      ['wind', '모래결'],
    ]) {
      await select.selectOption(mask)
      await select.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await legend.getByText(text, { exact: true }).waitFor()
      await shot(mask)
      compare(clean, await png('export-' + mask))
      assert.equal(await select.inputValue(), mask)
    }
    await button('산지 진단 닫기').click()
    assert.equal(await select.inputValue(), '')
    assert.ok(await page.locator('aside').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    console.log('Four diagnostic overlays, live blend and undo, conservation, clean PNG exports')
    await button('생성').click()
    await button('다음 시드 생성').scrollIntoViewIfNeeded()
    await shot('generation')
    for (const i of [1, 2]) {
      await button('다음 시드 생성').click()
      await page.getByText('시드 ' + (initial.seed + i) + ' · 촬영 높이 맞춤', { exact: true }).waitFor()
      await ready()
      assert.equal(Number(await label('시드').inputValue()), initial.seed + i)
    }
    const generated = await save('variant')
    assert.equal(generated.seed, initial.seed + 2)
    assert.notEqual(generated.camera[0].eye[1], initial.camera[0].eye[1])
    assert.notEqual(generated.bookmarks[1].eye[1], initial.bookmarks[1].eye[1])
    for (const [i, pose] of generated.camera.entries()) {
      const source = initial.camera[i]
      assert.equal(pose.at, source.at)
      assert.equal(pose.fov, source.fov)
      assert.equal(pose.eye[0], source.eye[0])
      assert.equal(pose.eye[2], source.eye[2])
      assert.ok(Math.abs(pose.target[1] - pose.eye[1] - (source.target[1] - source.eye[1])) < 1e-6)
    }
    const variant = await png('seed')
    assert.ok(measureRGB(clean, variant).mean > 3)
    await button('실측 기복').click()
    await page.getByText('실측 기복 · 촬영 높이 맞춤', { exact: true }).waitFor()
    await ready()
    for (const name of ['산맥 변형량', '침식 상한', '융기·하각 상한', '바람 그늘 두께'])
      assert.equal(Number(await label(name).inputValue()), 0)
    await key(shortcut + 'z')
    await page.getByText('실행 취소', { exact: true }).waitFor()
    await ready()
    assert.deepEqual(await save('undo'), generated)
    compare(variant, await png('undo'))
    const count = label('근경 자갈 밀도')
    await count.fill('0')
    await count.press('Enter')
    await png('no-pebbles')
    assert.equal(Number(await count.inputValue()), 0)
    console.log('Reseed twice, reframe, save, reset to surveyed relief, undo and resolve gravel density')
    await button('속성 닫기').click()
    await key('m')
    await label('바탕 재질 비율').getByText(/자갈/).waitFor()
    await shot('map')
    assert.ok(await page.locator('.terrain-map').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await key('m')
    assert.equal(await page.getByRole('alert').count(), 0)
    console.log('Triangle material probe and map fit')
  },
)
