import assert from 'node:assert/strict'
import { run, ready, settle, stats } from './launch.mjs'
import { button, click, tool, shot, download } from './actions.mjs'
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
async function separate(page, title) {
  await click(page, '도구 추가')
  await click(page, '새 탭에서 열기')
  await click(page, title + ' 추가')
  await tab(page, title).waitFor()
}
const reading = (area) =>
  area.evaluate((el) => ({
    start: el.selectionStart,
    end: el.selectionEnd,
    top: el.scrollTop,
    left: el.scrollLeft,
    value: el.value.slice(el.selectionStart, el.selectionEnd),
    focused: document.activeElement === el,
  }))
await run(async ({ open, dir, save }) => {
  const page = await open(1440, 900)
  await ready(page)
  await separate(page, '선언 편집기')
  const code = tool(page, 'declaration-1'),
    area = code.getByLabel('월드 선언')
  await click(code, 'YAML 사본')
  const yaml = await area.inputValue()
  const n = yaml.lastIndexOf('west-guard')
  assert.ok(n >= 0)
  await area.evaluate((el, offset) => {
    el.focus()
    el.setSelectionRange(offset, offset + 'west-guard'.length)
    el.scrollTop = 20 * (el.value.slice(0, offset).split('\n').length - 4)
  }, n)
  await settle(page)
  const before = await reading(area)
  await separate(page, '신호 연결')
  const links = tool(page, 'signals-1'),
    text = links.getByLabel('신호 YAML')
  const valid = await text.inputValue()
  assert.match(valid, /kind: remap/)
  await text.fill(valid.replace(/^ *- \{ kind: remap.*$/m, ''))
  await settle(page)
  assert.doesNotMatch(await text.inputValue(), /kind: remap/)
  assert.ok(await button(links, '진단 위치 열기').isVisible())
  await click(links, '진단 위치 열기')
  await settle(page)
  const target = await reading(text)
  assert.equal(target.value, 'm/s2')
  await tab(page, '선언 편집기').click()
  await settle(page)
  const restored = await reading(area)
  const mode = await button(code, 'YAML 사본').getAttribute('aria-pressed')
  await save('reading', { before, restored, target, mode })
  assert.equal(mode, 'true')
  assert.deepEqual(restored, { ...before, focused: false })
  await shot(page, dir, 'restored')
  await tab(page, '신호 연결').click()
  await settle(page)
  assert.deepEqual(await reading(text), { ...target, focused: false })
  const numbers = links.locator('[data-line]')
  const diagnostic = links.locator('[data-line="41"]')
  assert.ok(await diagnostic.isVisible())
  assert.ok(await diagnostic.evaluate((el) => el.classList.contains('problem')))
  assert.equal(await diagnostic.innerText(), '41')
  await shot(page, dir, 'signal')
  await text.press('Control+g')
  const position = links.getByRole('textbox', { name: '이동할 줄과 열' })
  await position.fill('999999')
  await position.press('Enter')
  assert.equal(await position.getAttribute('aria-invalid'), 'true')
  await position.press('Escape')
  assert.deepEqual(await reading(text), { ...target, focused: true })
  await text.press('Control+g')
  await position.fill('41:22')
  await position.press('Enter')
  await settle(page)
  assert.equal((await reading(text)).start, target.start)
  assert.equal((await reading(text)).end, target.start)
  await click(links, '신호 취소')
  const load = async (content) => {
    await links.locator('input[type=file]').setInputFiles({
      name: 'comparison.signals.yaml',
      mimeType: 'text/yaml',
      buffer: Buffer.from(content),
    })
    await page.waitForFunction(() => document.querySelector('.pending-dot'))
    await settle(page)
  }
  await load(valid.replace(/^ *- \{ kind: remap.*$/m, '').replaceAll('\n', '\r\n'))
  await click(links, '진단 위치 열기')
  assert.equal((await reading(text)).value, 'm/s2', 'Windows line endings must not shift the diagnostic')
  await click(links, '신호 취소')
  await load('# check\n'.repeat(12000) + valid)
  await text.press('Control+g')
  await position.fill('12041')
  await position.press('Enter')
  await settle(page)
  const jump = await reading(text)
  assert.ok(jump.top > 220000)
  assert.ok((await numbers.count()) < 80, 'only visible line numbers should be mounted')
  assert.ok(await links.locator('[data-line="12041"]').isVisible())
  await shot(page, dir, 'large')
  await click(links, '신호 취소')
  await tab(page, '선언 편집기').click()
  await click(code, 'TypeScript 원본')
  await tab(page, '캔버스 1').click()
  await tab(page, '선언 편집기').click()
  assert.ok(await area.evaluate((el) => el.readOnly))
  await click(code, 'YAML 사본')
  assert.deepEqual(await reading(area), { ...before, focused: false })
  await page.setViewportSize({ width: 375, height: 820 })
  await settle(page)
  await shot(page, dir, 'mobile')
  assert.ok(await code.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.setViewportSize({ width: 1600, height: 960 })
  await click(page, '오른쪽으로 분할')
  await settle(page)
  await shot(page, dir, 'split')
  const result = await download(page, dir, button(page, '배치 저장'), 'position.editor.json')
  assert.doesNotMatch(JSON.stringify(result), /selectionStart|scrollTop|reading|cursor/)
  const end = await stats(page)
  assert.equal(end.revision, 0)
  assert.equal(end.installations, 1)
  await save('report', { before, target, restored, jump, end })
  console.log(
    'PASS independent source positions, line navigation, diagnostics, compact view and 12k lines',
    dir,
  )
})
