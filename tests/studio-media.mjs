import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { seconds } from '../src/engine/chrono/index.ts'
import { music, stem, crossfade, onOutput, replaceRoute, soundtrack } from '../src/engine/audio/index.ts'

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
