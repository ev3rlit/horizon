import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  audioGraph,
  bus,
  looping,
  mix,
  control,
  gain,
  pan,
  lowpass,
  speaker,
  replaceBus,
} from '../../../packages/engine/src/audio/index.ts'
import { range, normalized } from '../../../packages/engine/src/units/index.ts'
import { milliseconds } from '../../../packages/engine/src/chrono/index.ts'

export async function checkAudioGraph({ page, panel, editor, time, summary, output }) {
  const wind = bus(
    'air',
    looping('wind'),
    lowpass(control('high', range('Hz', 200, 10800), milliseconds(120)), -3),
    gain(control('level', normalized())),
  )
  const shore = audioGraph('Shore', wind, speaker('main', mix('air')))
  const water = bus(
    'river',
    looping('water'),
    pan(control('side', range('ratio', -1, 1), milliseconds(30))),
    gain(control('level', normalized(), milliseconds(70))),
  )
  const valley = audioGraph(
    'Valley',
    shore,
    water,
    bus('rain', looping('rainfall')),
    replaceBus(speaker('main', mix('air', 'river'), 0.84, milliseconds(600), milliseconds(110))),
  )
  const file = join(output, 'valley.audioGraph.yaml')
  const text = '# 🏔️ 계곡의 환경음\n' + stringify(valley)
  await writeFile(file, text)
  await time.fill('')
  const readout = await summary(file, text)
  assert.deepEqual(readout.slice(0, 2), ['오디오 경로', 'Valley'])
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const input = (name) => panel.getByRole('spinbutton', { name: name + ' 목표값', exact: true })
  const selected = () =>
    editor.evaluate((el) => ({
      at: el.selectionStart,
      token: el.value.slice(el.selectionStart, el.selectionEnd),
    }))
  const status = panel.locator('[data-control-status]')
  assert.equal(await status.textContent(), '범위 중앙값')
  assert.equal(await input('level').inputValue(), '0.5')
  assert.equal(await input('high').inputValue(), '5500')
  await input('side').fill('-2')
  assert.ok(await button('제어값 검사').isDisabled())
  assert.match(await panel.locator('[data-control-error]').textContent(), /side/)
  await input('side').fill('-0.48')
  await input('level').fill('0.375')
  await panel.getByRole('slider', { name: 'high 범위' }).press('End')
  assert.equal(await input('high').inputValue(), '10800')
  assert.equal(await status.textContent(), '변경 중')
  await button('제어값 검사').click()
  await status.filter({ hasText: '검사 완료' }).waitFor()
  assert.equal(await input('level').inputValue(), '0.375')
  assert.equal(await input('side').inputValue(), '-0.48')
  assert.equal(await editor.inputValue(), text)
  assert.deepEqual(await panel.locator('[data-audio-target="level"]').allTextContents(), [
    '0.375',
    '0.375',
  ])
  await page.screenshot({ path: join(output, 'audio-controls.png') })
  await button('river 게인 값').click()
  assert.deepEqual(await selected(), { at: text.lastIndexOf('level'), token: 'level' })
  await button('level 제어 정의').click()
  assert.deepEqual(await selected(), { at: text.indexOf('level'), token: 'level' })
  await button('main 출력 정의').click()
  assert.deepEqual(await selected(), { at: text.lastIndexOf('main'), token: 'main' })
  await button('main 입력 river').click()
  assert.deepEqual(await selected(), { at: text.lastIndexOf('river'), token: 'river' })
  await button('rain 미사용 버스').click()
  assert.equal((await selected()).token, 'rain')
  await page.screenshot({ path: join(output, 'audio-routes.png') })
  if (page.viewportSize()) {
    const original = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 790 })
    await input('side').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(output, 'audio-narrow.png') })
    const size = await panel
      .locator('.source-report dl')
      .evaluate((el) => [el.scrollWidth, el.clientWidth])
    assert.ok(size[0] <= size[1] + 1, JSON.stringify(size))
    await page.setViewportSize(original)
  }
  // A fresh source must not inherit a previous graph's controls.
  const other = join(output, 'shore.audioGraph.json')
  const json = JSON.stringify(shore, null, 2)
  await writeFile(other, json)
  await summary(other, json)
  assert.equal(await status.textContent(), '범위 중앙값')
  assert.equal(await input('level').inputValue(), '0.5')
  assert.equal(await input('side').count(), 0)
  await time.fill('0.5')
  return { controls: 3, linkedUses: 2, unused: 1 }
}
