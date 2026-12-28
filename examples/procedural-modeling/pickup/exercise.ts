// Interactive smoke, without measurement markers. Use real pointer and keyboard
// input, then reload the saved source on the same tab.
import assert from 'node:assert/strict'
import { session } from './browser'
import { controls, defaults } from './parameters'
import { readModelProjectSync } from '../../../packages/engine/src/modeling/project-source'
import { read } from './parameters'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

await session(process.argv.slice(2), async ({ page, folder, click, step, waitPhase, snap, host }) => {
  const stage = page.locator('.tp-stage canvas')
  const bed = page.locator('#talus-bedLength')
  const direct = page.getByRole('spinbutton', { name: '적재함 길이 직접 입력' })
  const inspect = async () => ({
    bed: await bed.inputValue(),
    numeric: await direct.inputValue(),
    selected: await page.locator('.tp-source b').textContent(),
    pose: await page.locator('.tp-shots button[aria-pressed=true]').textContent(),
  })
  assert.equal(await page.getByRole('slider').count(), 17)
  await snap('open')
  const size = await stage.boundingBox()
  assert.ok(size)
  await click('후면')
  await waitPhase('settled')
  await page.mouse.click(size.x + size.width * 0.5, size.y + size.height * 0.456)
  await page.locator('.tp-source b').waitFor()
  assert.match((await inspect()).selected ?? '', /테일게이트/)
  if (host === 'editor') {
    await page.locator('.tp-source summary').click()
    assert.match(await page.locator('.tp-source').innerText(), /values\.bedLength/)
    await snap('declaration')
    await page.locator('.tp-source summary').click()
  }
  await click('후방 ¾')
  await waitPhase('settled', 1580)
  await snap('before')
  const rect = await bed.boundingBox()
  assert.ok(rect)
  const { min, max } = controls.bedLength
  const x = (length: number) => rect.x + 7.5 + ((rect.width - 15) * (length - min)) / (max - min)
  const y = rect.y + rect.height * 0.5
  const { mouse } = page
  step('drag')
  await mouse.move(x(1580), y)
  await mouse.down()
  for (const value of [1710, 1960, 1800, 2080]) {
    await mouse.move(x(value), y, { steps: 5 })
    await waitPhase('preview', value)
    assert.equal(await bed.inputValue(), String(value))
  }
  const dragging = await inspect()
  assert.equal(dragging.pose, '후방 ¾')
  assert.match(dragging.selected ?? '', /테일게이트/)
  step('held', dragging)
  await snap('dragging')
  await mouse.up()
  await waitPhase('settled', 2080)
  await snap('after')
  assert.deepEqual(dragging, await inspect())
  await click('실행 취소')
  await waitPhase('drawn', 1580)
  assert.equal(await page.getByRole('button', { name: '실행 취소', exact: true }).isEnabled(), false)
  await click('다시 실행')
  await waitPhase('drawn', 2080)
  await click('선택 해제')
  await direct.fill('1820')
  await direct.press('Enter')
  await waitPhase('drawn', 1820)
  await click('저장')
  const download = page.waitForEvent('download')
  await click('JSON 파일 저장')
  const path = join(folder, 'talus.json')
  await (await download).saveAs(path)
  assert.deepEqual(read(readModelProjectSync({ packageText: readFileSync(path, 'utf8') })).root.values, {
    ...defaults,
    bedLength: 1820,
  })
  await click('기본값 복원')
  await waitPhase('drawn', 1580)
  await click('저장본 다시 열기')
  await waitPhase('drawn', 1820)
  await click('롱베드')
  await waitPhase('drawn', 2080)
  await click('오프로드')
  await waitPhase('drawn', 1470)
  await page.locator('input[type=file]').setInputFiles(path)
  await waitPhase('drawn', 1820)
  step('restore')
  await page.reload()
  await waitPhase('drawn', 1820, 55000)
  assert.equal(await direct.inputValue(), '1820')
  await click('기본값 복원')
  await waitPhase('settled', 1580)
  await click('소재')
  await waitPhase('settled', 1580)
  await snap('finish')
  await click('무광')
  await waitPhase('settled', 1580)
  const u = size.x + size.width * 0.5,
    v = size.y + size.height * 0.5
  await mouse.move(u, v)
  await mouse.down()
  await mouse.move(u + 82, v + 54, { steps: 7 })
  await mouse.up()
  await mouse.wheel(0, -72)
  await mouse.down({ button: 'right' })
  await mouse.move(u + 46, v + 27, { steps: 6 })
  await mouse.up({ button: 'right' })
  await waitPhase('settled')
  assert.equal(await page.locator('.tp-shots button[aria-pressed=true]').count(), 0)
  await click('시점 초기화')
  await waitPhase('settled')
  await click('뷰포트 확대')
  await page.waitForFunction(() => document.querySelector('canvas')!.clientWidth === innerWidth)
  await waitPhase('settled')
  await snap('wide')
  await click('패널 표시')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.querySelector('canvas')!.clientWidth === 390)
  await waitPhase('settled')
  await snap('mobile')
  step('checks', { controls: 17, host, held: dragging, roundTrip: 1820, undo: 1580, redo: 2080 })
})
