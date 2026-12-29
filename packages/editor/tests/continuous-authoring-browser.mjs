import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run } from './launch.mjs'

await withGpuLock(() =>
  run(async ({ open, save, dir }) => {
    const page = await open(3148, 2100, '&project=open')
    const gl = !!process.env.GL
    const entry = page.getByRole('link', { name: '연속 월드 저작' })
    if (gl) await entry.evaluate((a) => (a.href += '?gl'))
    await entry.click()
    page.setDefaultTimeout(12000)
    const app = page.getByTestId('authoring')
    const get = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => get(name).click()
    const physical = (letter) =>
      page.locator('canvas[data-branch="' + letter + '"][data-ready=true]').first()
    const stage = physical('A')
    await stage.waitFor({ timeout: 60000 })
    await click('전체 작업 공간')
    await page.locator('canvas[data-branch=A][data-scene=passage][data-ready=true]').waitFor()
    const backend = await stage.getAttribute('data-backend')
    console.log('Display', backend)
    const evidence = []
    const capture = async (name) => {
      await stage.waitFor()
      const data = await stage.evaluate((canvas) => ({ ...canvas.dataset }))
      const { x, y, width: w, height: h } = await stage.boundingBox()
      const shot = await page.screenshot({
        path: join(dir, name + '.png'),
        clip: { x: Math.round(x), y: Math.round(y), width: w, height: h },
      })
      const { width, height, data: rgba } = PNG.sync.read(shot)
      const offset =
        (Math.floor((440.5 * height) / 720) * width + Math.floor((880.5 * width) / 1280)) * 4
      const pixel = [...rgba.subarray(offset, offset + 4)]
      const result = {
        name,
        width,
        height,
        data,
        pixel,
        owner: await app.evaluate((node) => ({ ...node.dataset })),
        tracks: await page
          .locator('[data-track]')
          .evaluateAll((rows) => rows.map((el) => ({ ...el.dataset }))),
      }
      evidence.push(result)
      return result
    }
    const first = await capture('origin')
    assert.deepEqual([first.width, first.height], [1280, 720])
    const pixel = async (x, y) => {
      await stage.scrollIntoViewIfNeeded()
      const box = await stage.boundingBox()
      return [box.x + ((x + 0.5) / 1280) * box.width, box.y + ((y + 0.5) / 720) * box.height]
    }
    const chooseTool = async (name) => {
      if ((await get(name).getAttribute('aria-pressed')) !== 'true') await click(name)
    }
    await chooseTool('면 선택')
    await page.mouse.click(...(await pixel(880, 440)))
    await page.getByLabel('의견', { exact: true }).fill('넓혀 주세요')
    await page.getByText('이 시점부터 1초', { exact: true }).click()
    await click('의견 저장')
    const feedback = await page.locator('[data-note=f1]').evaluate((note) => ({ ...note.dataset }))
    assert.deepEqual(
      [
        feedback.birth,
        feedback.part,
        feedback.call,
        feedback.argument,
        feedback.origin,
        feedback.asset,
        feedback.revision,
        feedback.frame,
      ],
      [
        'e1',
        'east.right',
        'facility.frame',
        'east',
        'common',
        'facility/frame@1',
        '100',
        first.data.serial,
      ],
    )
    await click('f1 그래프 · facility.frame → east')
    assert.equal(await page.locator('[data-graph=f1]:focus').count(), 1)
    await click('f1 속성 · 폭 (mm)')
    assert.equal(await page.locator('[data-property=f1]:focus').count(), 1)
    await click('의견 닫기')
    const timeline = page.getByLabel('시간 이동', { exact: true })
    const f1 = page.locator('button.ca-note').first()
    for (const [step, show] of [
      [119, false],
      [120, true],
      [179, true],
      [180, false],
      [130, true],
    ]) {
      await timeline.fill(String(step))
      assert.equal(await f1.getAttribute('data-current'), String(show))
    }
    await chooseTool('화살표')
    await page.mouse.move(...(await pixel(319.5, 179.5)))
    await page.mouse.down()
    await page.mouse.move(...(await pixel(959.5, 539.5)))
    await page.mouse.up()
    await page.getByLabel('의견', { exact: true }).fill('통로')
    await click('의견 저장')
    await click('의견 닫기')
    await click('A · 플레이 시점 변경')
    await stage.waitFor()
    const line = JSON.parse(await page.locator('.ca-mark[data-feedback=f2]').getAttribute('data-points'))
    for (const [index, x, y] of [
      [0, 0.25, 0.25],
      [line.length - 1, 0.75, 0.75],
    ]) {
      assert.ok(Math.abs(line[index][0] - x) < 1 / 1280 && Math.abs(line[index][1] - y) < 1 / 720)
    }
    await page.screenshot({ path: join(dir, 'arrow.png') })
    await click('A · 플레이 시점 변경')
    await stage.waitFor()
    await chooseTool('면 선택')
    await click('표시 숨기기')
    const level = page.getByLabel('레벨 대상')
    const model = page.getByLabel('모델 대상')
    await level.selectOption('west')
    assert.equal(await model.inputValue(), 'west')
    await page.getByText('모델 선택 연결').click()
    await level.selectOption('east')
    assert.equal(await model.inputValue(), 'west')
    await page.getByText('모델 선택 연결').click()
    assert.equal(await model.inputValue(), 'east')
    await click('피해 10')
    await click('열쇠 획득')
    await click('나무 이동')
    await click('폭 변경')
    await click('B 취소')
    await click('B 재실행')
    await page.locator('canvas[aria-label="B · 모델"][data-ready=true][data-revision="4"]').waitFor()
    const edited = await capture('edited')
    assert.equal(edited.owner.revision, '100')
    assert.ok(Number(edited.owner.tick) > Number(first.owner.tick))
    assert.deepEqual([edited.owner.hp, edited.owner.key], ['90', '1'])
    await page.screenshot({ path: join(dir, 'editor.png') })
    await click('선택한 변경 비교')
    await click('동일 입력으로 밀기')
    for (const id of ['T', 'K'])
      await page.locator('[data-track="' + id + '"][data-step="120"]').waitFor()
    const compared = await capture('compared')
    const t = compared.tracks.find((row) => row.track === 'T'),
      k = compared.tracks.find((row) => row.track === 'K')
    assert.ok(Number(t.contact) > 0 && t.passed === '0' && Number(t.z) > 0.85)
    assert.ok(k.contact === '0' && k.passed === '81' && Math.abs(Number(k.z) + 3) < 0.001)
    await page.screenshot({ path: join(dir, 'pair.png') })
    await click('승인')
    await click('A에 적용')
    const revision = async (n) =>
      page.locator('canvas[data-branch="A"][data-ready=true][data-revision="' + n + '"]').waitFor()
    await revision(101)
    const wide = await capture('applied')
    assert.notDeepEqual(first.pixel, wide.pixel)
    const original = PNG.sync.read(await readFile(join(dir, 'origin.png')))
    const updated = PNG.sync.read(await readFile(join(dir, 'applied.png')))
    const mask = new PNG({ width: 1280, height: 720 })
    let changes = 0
    for (let i = 0; i < mask.data.length; i += 4) {
      const changed = original.data.readUInt32LE(i) !== updated.data.readUInt32LE(i)
      if (changed) changes++
      mask.data.writeUInt32LE(changed ? 0xffffffff : 0xff000000, i)
    }
    await writeFile(join(dir, 'changed.png'), PNG.sync.write(mask))
    assert.equal(mask.data[(440 * 1280 + 880) * 4], 255)
    assert.equal(mask.data[(440 * 1280 + 1080) * 4], 0)
    await page.mouse.click(...(await pixel(880, 440)))
    await page.getByText('표시된 문틀을 선택하세요.').waitFor()
    const drive = async (name, passed) => {
      await click('운반대 밀기')
      await page
        .locator('[data-track="A"][data-step="120"][data-passed="' + (passed ? 81 : 0) + '"]')
        .waitFor()
      const frame = await capture(name)
      const last = frame.tracks.find((track) => track.track === 'A')
      assert.equal(last.contact, passed ? '0' : '42')
    }
    await drive('applied-passed', true)
    await click('입구 점유')
    await click('A 취소')
    await page.getByText(/보류 · 운반대/).waitFor()
    assert.equal((await capture('occupied')).owner.revision, '101')
    await click('입구 비우기')
    await click('A 취소')
    await revision(102)
    const undo = await capture('undo')
    assert.deepEqual(undo.pixel, first.pixel)
    await drive('undo-stopped', false)
    await click('A 재실행')
    await revision(103)
    const redo = await capture('redo')
    assert.deepEqual([redo.owner.hp, redo.owner.key], ['90', '1'])
    assert.deepEqual(redo.pixel, wide.pixel)
    await page.getByText('원본 · 동 4800 / 서 2400 mm').waitFor()
    await drive('redo-passed', true)
    await page.getByLabel('플레이 대상').selectOption('west')
    await stage.waitFor()
    await drive('west-stopped', false)
    await page.getByText('모델 선택 연결').click()
    await click('배치 저장')
    const desk = await page.evaluate(() => localStorage.getItem('everlight.continuous.desk.v1'))
    assert.deepEqual(Object.keys(JSON.parse(desk)).sort(), ['follows', 'layout', 'pin'])
    assert.doesNotMatch(desk, /넓혀 주세요|통로|credential|grant|author|intent/)
    await page.reload()
    await stage.waitFor()
    await click('전체 작업 공간')
    const personal = page.locator('button.ca-note')
    assert.equal(await personal.count(), 2)
    assert.match(await personal.nth(0).innerText(), /넓혀 주세요/)
    assert.match(await personal.nth(1).innerText(), /화면 고정 · 통로/)
    assert.equal(await timeline.inputValue(), '130')
    assert.equal(await page.getByLabel('플레이 대상').inputValue(), 'west')
    const beforeApply = await personal.allTextContents()
    await click('배치 열기')
    await click('배치 적용')
    assert.equal(await page.getByLabel('모델 선택 연결').isChecked(), false)
    assert.deepEqual(await personal.allTextContents(), beforeApply)
    await personal.first().click()
    assert.deepEqual(await page.locator('[data-note=f1]').evaluate((n) => ({ ...n.dataset })), feedback)
    await save('continuous', { backend, evidence, feedback, changes, line })
    console.log(
      JSON.stringify({ backend, t, k, narrow: first.pixel, wide: wide.pixel, redo: redo.owner }),
    )
    assert.equal(backend, gl ? 'WebGL 2' : 'WebGPU')
  }),
)
