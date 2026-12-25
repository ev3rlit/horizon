import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { seconds } from '../../../packages/engine/src/chrono/index.ts'
import { declarationWriter } from '../../../packages/engine/src/authoring.ts'
import {
  vfx,
  vfxSequence,
  burstAt,
  emission,
  space,
  delay,
  after,
  lightFlash,
  sparks,
  shockwave,
  replaceLayer,
} from '../../../packages/engine/src/vfx/index.ts'
import {
  music,
  stem,
  crossfade,
  onOutput,
  replaceRoute,
  soundtrack,
} from '../../../packages/engine/src/audio/index.ts'

export async function checkMusic({ page, panel, editor, time, summary, output }) {
  const route = (target) => onOutput('dock', crossfade(target, seconds(2)), 'Pilot')
  const theme = music(
    'Deck',
    music('Shore', stem('wind'), stem('water'), route('wind')),
    stem('bell'),
    replaceRoute(route('water')),
    onOutput('ring', crossfade('bell', seconds(1))),
  )
  const cue = (time, name, entity = 'Pilot') => ({ time, name, entity, rule: 'call', value: 1 })
  const score = soundtrack(
    theme,
    cue(0, 'dock', 'Crew'),
    cue(1, 'dock'),
    cue(1.5, 'dock'),
    cue(2, 'ring'),
  )
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const selection = () =>
    editor.evaluate((e) => ({
      at: e.selectionStart,
      value: e.value.slice(e.selectionStart, e.selectionEnd),
    }))
  const name = join(output, 'deck.soundtrack.yaml')
  const text = '# ⛵ 선착장\n' + stringify(score)
  await writeFile(name, text)
  await time.fill('2.5')
  await summary(name, text)
  const gains = panel.getByRole('meter')
  assert.deepEqual(
    await gains.evaluateAll((meters) => meters.map((m) => m.getAttribute('aria-label'))),
    ['wind 게인', 'water 게인', 'bell 게인'],
  )
  const values = await gains.evaluateAll((meters) =>
    meters.map((m) => Number(m.getAttribute('aria-valuenow'))),
  )
  for (const [i, value] of [0.5, 0.5, Math.SQRT1_2].entries())
    assert.ok(Math.abs(values[i] - value) < 1e-12)
  assert.deepEqual(await panel.locator('[data-mix-event]').allTextContents(), ['1초dock', '2초ring'])
  await page.screenshot({ path: join(output, 'music.png') })
  await button('water 음원 정의').click()
  assert.equal((await selection()).value, 'water')
  await button('dock 전환 대상').click()
  assert.deepEqual(await selection(), { at: text.lastIndexOf('water'), value: 'water' })
  await button('출력 2 원문').click()
  assert.deepEqual(await selection(), {
    at: text.indexOf('dock', text.indexOf('time: 1\n')),
    value: 'dock',
  })
  await button('이전 시점').click()
  await panel.getByRole('status').filter({ hasText: '검사 통과' }).waitFor()
  assert.equal(await time.inputValue(), '2')
  assert.equal(await gains.nth(2).getAttribute('aria-valuenow'), '0')
  await button('다음 시점').click()
  await panel.getByRole('status').filter({ hasText: '검사 통과' }).waitFor()
  assert.equal(await time.inputValue(), '3')
  assert.equal(await gains.nth(2).getAttribute('aria-valuenow'), '1')
  await button('1초로 이동').click()
  await panel.getByRole('status').filter({ hasText: '검사 통과' }).waitFor()
  assert.equal(await time.inputValue(), '1')
  assert.equal(await gains.nth(0).getAttribute('aria-valuenow'), '1')
  const tail = JSON.stringify(soundtrack(theme, cue(86400, 'dock')))
  const late = join(output, 'tail.soundtrack.json')
  await writeFile(late, tail)
  await time.fill('86401')
  await summary(late, tail)
  assert.ok(Math.abs(Number(await gains.nth(1).getAttribute('aria-valuenow')) - Math.SQRT1_2) < 1e-12)
  await time.fill('0.5')
  return { values, transitions: 2, tail: 86401 }
}

export async function checkParticles({ page, panel, editor, time, summary, output }) {
  const effect = vfx(
    'Pier',
    after('flash', sparks('spray', 7)),
    lightFlash(),
    after('spray', shockwave('mist')),
    replaceLayer(delay(seconds(0.01), after('flash', sparks('spray', 3)))),
  )
  const input = emission(space('Pier', 'm'), [0, 0, 3], [0, 0, -1], 7)
  const at = (t) => burstAt(seconds(t), input)
  const doc = declarationWriter('yaml')(vfxSequence(effect, at(0.1), at(0.2), at(0.2)))
  if (!doc.ok) assert.fail(doc.error.code)
  const text = '# ⛵ 방파제\n' + doc.value
  const file = join(output, 'pier.vfxSequence.yaml')
  await writeFile(file, text)
  await time.fill('0.2')
  const readout = await summary(file, text)
  assert.deepEqual(readout.slice(0, 5), ['방출 기록', 'Pier', '5개', '15개', '0.2초 / 0.97초'])
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const selection = () =>
    editor.evaluate((e) => ({
      at: e.selectionStart,
      value: e.value.slice(e.selectionStart, e.selectionEnd),
    }))
  const layers = panel.locator('[data-layer-window]')
  const times = await layers.evaluateAll((rows) =>
    rows.map((row) => [row.dataset.layerWindow, row.dataset.start, row.dataset.end]),
  )
  assert.deepEqual(times, [
    ['spray', '0.1', '0.45'],
    ['flash', '0', '0.09'],
    ['mist', '0.45', '0.77'],
  ])
  const order = panel.getByRole('combobox', { name: '층 정렬' })
  assert.equal(await order.inputValue(), 'draw')
  await order.selectOption('execution')
  assert.deepEqual(await layers.evaluateAll((rows) => rows.map((row) => row.dataset.layerWindow)), [
    'flash',
    'spray',
    'mist',
  ])
  const states = panel.locator('[data-active-layer]')
  assert.deepEqual(
    await states.evaluateAll((rows) => rows.map((r) => [r.dataset.activeLayer, r.dataset.burst])),
    [
      ['spray', '0'],
      ['flash', '1'],
      ['flash', '2'],
    ],
  )
  await page.screenshot({ path: join(output, 'bursts.png') })
  const viewport = page.viewportSize()
  if (viewport) {
    await page.setViewportSize({ width: 390, height: 790 })
    await order.scrollIntoViewIfNeeded()
    assert.ok(
      await panel.locator('.source-report dl').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    )
    await page.screenshot({ path: join(output, 'bursts-narrow.png') })
    await page.setViewportSize(viewport)
  }
  await button('spray 층 정의').click()
  assert.deepEqual(await selection(), {
    at: text.lastIndexOf('"id": "spray"') + '"id": '.length,
    value: '"spray"',
  })
  await button('방출 3 원문').click()
  assert.deepEqual(await selection(), { at: text.lastIndexOf('0.2'), value: '0.2' })
  const step = async (name, value) => {
    await button(name).click()
    await panel.getByRole('status').filter({ hasText: '검사 통과' }).waitFor()
    assert.equal(await time.inputValue(), value)
  }
  await step('이전 시점', '0.19')
  assert.equal(await states.count(), 0)
  assert.equal(await order.inputValue(), 'execution')
  await order.selectOption('draw')
  assert.deepEqual(await layers.evaluateAll((rows) => rows.map((row) => row.dataset.layerWindow)), [
    'spray',
    'flash',
    'mist',
  ])
  await step('다음 시점', '0.2')
  await step('다음 시점', '0.29')
  assert.equal(await states.count(), 1)
  await step('방출 1 시점으로 이동', '0.1')
  assert.equal(await states.count(), 1)
  const raw = JSON.stringify(effect)
  const source = join(output, 'pier.vfx.json')
  await writeFile(source, raw)
  const planned = await summary(source, raw)
  assert.deepEqual(planned.slice(0, 4), ['입자 효과', 'Pier', '3개', '5개'])
  assert.equal(await button('방출 1 원문').count(), 0)
  assert.equal(await states.getAttribute('data-active-layer'), 'spray')
  await page.screenshot({ path: join(output, 'effect.png') })
  await time.fill('0.5')
  return { times, shots: 3, peak: 15 }
}
