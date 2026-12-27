import assert from 'node:assert/strict'
import { run, ready, stats } from './launch.mjs'
import { add, click, tool, button, download, inputFile, shot } from './actions.mjs'

await run(async ({ open, dir }) => {
  const page = await open(1440, 900, '&project=open')
  await page.goto(new URL('/tests/project-tools.html?measure&gl', page.url()).href)
  await ready(page)
  await click(page, '도구 추가')
  await click(page, '계수기 v1 추가')
  const counter = tool(page, 'counter-1')
  await click(counter, 'counter-1 · 0')
  await button(counter, 'counter-1 · 1').waitFor()
  const saved = await download(page, dir, button(page, '배치 저장'), 'counter.editor.json')
  assert.equal(saved.notes.tools.find((t) => t.id === 'counter-1').properties.count, 1)
  await click(counter, 'counter-1 · 1')
  await button(counter, 'counter-1 · 2').waitFor()
  await inputFile(page, saved)
  await button(counter, 'counter-1 · 1').waitFor()
  async function locate(id) {
    await click(page, '공간 탐색')
    const finder = page.getByRole('searchbox', { name: '도구 찾기' })
    await finder.fill(id)
    await finder.press('Enter')
    await finder.waitFor({ state: 'hidden' })
  }
  const url = page.url()
  const initial = await stats(page)
  let extraPages = 0
  page.context().on('page', () => extraPages++)
  await add(page, 'UI')
  const panel = tool(page, 'ui-1')
  await click(panel, 'UI 선언 편집')
  const text = await panel.getByLabel('UI 선언 JSON').inputValue()
  await add(page, '상태 표시 v1')
  const status = tool(page, 'status-1')
  assert.equal(await status.getByRole('meter').getAttribute('value'), '75')
  await status.getByLabel('동작 이름').fill('정보 보기')
  await click(status, '적용')
  await click(status, '정보 보기')
  assert.match(await status.locator('output').textContent(), /inspect/)
  await click(status, '실행 취소')
  await button(status, '상세').waitFor()
  await click(status, '다시 실행')
  await button(status, '정보 보기').waitFor()
  await add(page, '기록 구간 v1')
  const interval = tool(page, 'interval-1')
  await interval.getByLabel('적용 이름').fill('선택 확정')
  await click(interval, '적용')
  await click(interval, '선택 확정')
  const event = await interval.locator('output').textContent()
  assert.ok(event.startsWith('select '))
  assert.deepEqual(JSON.parse(event.slice('select '.length)), {
    record: 'A',
    revision: 1,
    start: 1,
    end: 4,
  })
  const number = interval.getByRole('spinbutton', { name: '시작 번호' })
  for (const control of [number, button(interval, '선택 확정')]) {
    const contrast = await control.evaluate((element) => {
      const { color, backgroundColor } = getComputedStyle(element)
      function luminance(rgb) {
        const [r, g, b] = rgb.match(/\d+/g).map((value) => {
          const x = Number(value) / 255
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const a = luminance(color),
        b = luminance(backgroundColor)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    })
    assert.ok(contrast >= 4.5, 'Unreadable preview control contrast: ' + contrast)
  }
  await locate('status-1')
  await button(status, '정보 보기').waitFor()
  await shot(page, dir, 'canvas-tools')
  await locate('ui-1')
  assert.equal(await panel.getByLabel('UI 선언 JSON').inputValue(), text)
  const { workspace, revision } = await stats(page)
  assert.equal(revision, 0)
  assert.deepEqual(
    workspace.objects.filter((t) => initial.workspace.objects.some((a) => a.id === t.id)),
    initial.workspace.objects,
  )
  assert.equal(workspace.objects.length, initial.workspace.objects.length + 3)
  assert.equal(page.url(), url)
  assert.equal(extraPages, 0)
  console.log('PASS built-in UI and two registered tools on the editor canvas')
})
