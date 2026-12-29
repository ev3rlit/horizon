import assert from 'node:assert/strict'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run, settle } from './launch.mjs'

// Compare the two rings at a fixed pose. Local amounts belong to one instance,
// while edits to the shared burnish graph must reach both rings.
function difference(before, after) {
  const left = PNG.sync.read(before)
  const right = PNG.sync.read(after)
  const changed = { leftRing: 0, rightRing: 0, elsewhere: 0 }
  for (let y = 0; y < left.height; y++) {
    for (let x = 0; x < left.width; x++) {
      const i = 4 * (y * left.width + x)
      if ([0, 1, 2].every((c) => left.data[i + c] === right.data[i + c])) continue
      if (x >= 180 && x < 410 && y >= 180 && y < 400) changed.leftRing++
      else if (x >= 560 && x < 810 && y >= 190 && y < 435) changed.rightRing++
      else changed.elsewhere++
    }
  }
  return changed
}

await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    const page = await open(1360, 820, '&sample=material-walk&stop=handle')
    const ready = page.locator('.courtyard[data-ready="true"][data-part="handle"]')
    const controls = page.getByRole('region', { name: '부품별 흔적' })
    const key = (k) => page.keyboard.press(k)
    const shot = async (name) => {
      await settle(page)
      return page.screenshot({ path: join(dir, name + '.png') })
    }
    await ready.waitFor()
    await key('h')
    const original = await shot('original')
    await key('b')
    const slider = controls.getByLabel('손때로 닳은 황동 강도')
    assert.equal(await slider.inputValue(), '98')
    await shot('controls')
    await slider.press('Home')
    assert.equal(await slider.inputValue(), '0')
    await controls.getByLabel('흔적 조절 닫기').click()
    await key('h')
    const local = difference(original, await shot('right-only'))
    assert.ok(local.rightRing > 500)
    assert.equal(local.leftRing + local.elsewhere, 0)
    await key('b')
    await controls.getByTitle('이 흔적 제거').last().click()
    assert.equal(await controls.getByRole('slider').count(), 1)
    await controls.getByTitle('이 부품 원복').click()
    assert.equal(await slider.inputValue(), '98')
    await controls.getByLabel('흔적 조절 닫기').click()
    await key('h')
    assert.ok(original.equals(await shot('local-reset')))
    await key('b')
    await controls.locator('.cw-surface summary').click()
    await controls.getByLabel('부품 재료 검색').fill('황동')
    await controls.getByLabel('부품 바탕 재료').selectOption('catalog.x.brass@1')
    await controls.getByLabel('부품 가공 상태').selectOption('handle')
    await controls.getByRole('button', { name: '이 부품에 적용' }).click()
    await page.locator('.courtyard[data-placements="1"]').waitFor()
    await controls.getByLabel('흔적 조절 닫기').click()
    await key('h')
    const assigned = difference(original, await shot('brass'))
    assert.ok(assigned.rightRing > 500)
    assert.equal(assigned.leftRing + assigned.elsewhere, 0)
    await key('b')
    await controls.locator('.cw-surface summary').click()
    await controls.getByRole('button', { name: '바탕 원복' }).click()
    await page.locator('.courtyard[data-placements="0"]').waitFor()
    await controls.getByLabel('흔적 조절 닫기').click()
    await key('h')
    assert.ok(original.equals(await shot('brass-reset')))
    await key('b')
    await controls.getByTitle('이 흔적의 공통 재질 함수 열기').last().click()
    await page.locator('[data-node="pigment"].active').waitFor()
    const dark = page.locator('[data-material="inspector"]').getByLabel('dark 색상')
    const from = await dark.inputValue()
    await dark.fill('#81432b')
    await page.getByRole('tab', { name: '비의 공방', exact: true }).click()
    await ready.waitFor()
    await page.locator('.cw-status').waitFor({ state: 'detached' })
    await key('h')
    const shared = difference(original, await shot('shared'))
    assert.ok(shared.leftRing > 500 && shared.rightRing > 500)
    await key('h')
    const reset = page.getByTitle('원본 재질 모두 복원')
    await reset.click()
    await reset.waitFor({ state: 'detached' })
    await key('h')
    assert.ok(original.equals(await shot('shared-reset')))
    await save('checks', { local, assigned, shared, from, to: '#81432b', restoredByteForByte: true })
  }),
)
