// Browser acceptance for the six shipped artifacts, through the ordinary library and tool picker.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { run, ready, settle, stats } from './launch.mjs'
import { add, button, click, loaded, reveal, tool } from './actions.mjs'
import { importKit, place } from './bound-browser.mjs'
import { writePanelKit } from '../src/panels.ts'

const kits = new URL('../../../examples/interface-v3/panels/kits/', import.meta.url)
const receipt = async (page, id, count) =>
  page.waitForFunction(({ id, count }) => window.editorMetrics().panelSessions[id]?.applied === count, {
    id,
    count,
  })
async function interact(element, id) {
  if (id.startsWith('trace-')) {
    const entity = element.getByLabel('대상 엔티티')
    await entity.click()
    await entity.press('Enter')
    await entity.selectOption('')
    assert.equal(await entity.inputValue(), '')
    await entity.press('c')
    await settle(element.page())
    assert.equal(await entity.inputValue(), 'Corona')
    assert.match(await element.locator('[data-part=trace]').innerText(), /Corona/)
  } else if (id.startsWith('site-')) {
    const height = element.getByRole('textbox', { name: '높이 (m)', exact: true })
    await height.click()
    await height.press('End')
    await height.press('Backspace')
    assert.equal(await height.inputValue(), '51')
    await height.press('2')
    assert.equal(await height.inputValue(), '512')
    assert.ok(await height.evaluate((el) => el === el.ownerDocument.activeElement))
    assert.ok(await button(element, '적용').isEnabled())
  } else {
    const refresh = button(element, '새로고침')
    await refresh.click()
    await refresh.press('Space')
    assert.ok(await refresh.evaluate((el) => el === el.ownerDocument.activeElement))
    assert.ok((await button(element, '최신판으로 재시작').count()) > 0)
  }
}

async function checkSize(page, element, id, dir, metrics) {
  await click(element, '전체 화면')
  await settle(page)
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await settle(page)
    await interact(element, id)
    await settle(page)
    const facts = await element.locator('.bound-panel').evaluate((root) => {
      const fields = [...root.querySelectorAll('button,input,select')].filter(
        (el) => el.getClientRects().length > 0,
      )
      const issues = []
      if (
        /\b(idle|empty|stopped|unsupported|unavailable|disabled|summary|partial|recorded|initial)\b/.test(
          root.innerText,
        )
      )
        issues.push('raw status')
      const units = [...root.querySelectorAll('.bound-line > [data-numeric] + span:last-child')].filter(
        (el) => ['m', 'µs'].includes(el.textContent),
      )
      for (const unit of units) {
        const range = document.createRange()
        range.selectNodeContents(unit)
        const right = range.getBoundingClientRect().right
        const line = unit.parentElement.getBoundingClientRect()
        if (Math.abs(line.right - right) > 1) issues.push('unit alignment')
        const number = unit.previousElementSibling.getBoundingClientRect()
        if (Math.abs(number.top + number.height / 2 - line.top - line.height / 2) > 1)
          issues.push('unit wrap')
      }
      const actions = fields.filter((el) => ['적용', '취소'].includes(el.getAttribute('aria-label')))
      if (actions.length) {
        const [a, b] = actions.map((el) => el.getBoundingClientRect())
        if (!b || Math.abs(a.width - b.width) > 1 || Math.abs(a.top - b.top) > 1)
          issues.push('unaligned actions')
      }
      for (const [i, el] of fields.entries()) {
        if (!el.getAttribute('aria-label') || el.querySelector('svg'))
          issues.push('invalid name or mixed label')
        const a = el.getBoundingClientRect()
        for (const sibling of fields.slice(i + 1)) {
          const b = sibling.getBoundingClientRect()
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
          )
            issues.push('overlap')
        }
      }
      return {
        issues,
        units: units.length,
        controls: fields.length,
        width: root.clientWidth,
        overflow: root.scrollWidth - root.clientWidth,
      }
    })
    console.log(id, width, facts)
    assert.deepEqual(facts.issues, [])
    if (!id.startsWith('trace-')) assert.ok(facts.units > 0)
    assert.ok(facts.controls > 0 && facts.width > 0 && facts.overflow <= 1)
    metrics.push({ id, width, pointer: true, keyboard: true, ...facts })
    await element.screenshot({ path: join(dir, id + '-' + width + '.png') })
  }
  await click(element, '전체 화면 닫기')
  await settle(page)
}
async function camera(open, panel) {
  const page = await open(1900, 1100)
  await ready(page)
  const kit = writePanelKit([panel])
  assert.ok(kit.ok)
  await importKit(page, kit.value)
  await add(page, '월드 뷰포트')
  await page.waitForFunction(() =>
    window.editorMetrics().views.some((v) => v.id === 'viewport-1' && v.draws > 0),
  )
  const site = await place(page, panel)
  await click(page, '전체 배치 맞춤')
  await settle(page)
  const focus = button(site, '초점 맞추기')
  await site.getByLabel('대상 구조물').selectOption('west-guard')
  assert.ok(await focus.isDisabled())
  await site.getByLabel('편집 뷰').selectOption('viewport-1')
  await settle(page)
  const before = await stats(page)
  const pose = (state, id) => state.views.find((v) => v.id === id).pose
  const results = []
  for (const [feature, eye, target] of [
    ['west-guard', [-292.4, 329, -1394.5], [-95, 258.5, -2170]],
    ['east-guard', [-67.4, 329, -1354.5], [130, 258.5, -2130]],
  ]) {
    await site.getByLabel('대상 구조물').selectOption(feature)
    if (!results.length) await focus.click()
    else await focus.press('Enter')
    await receipt(page, panel.id + '-1', results.length + 1)
    await settle(page)
    const after = await stats(page)
    assert.deepEqual(pose(after, 'view'), pose(before, 'view'))
    assert.equal(after.revision, before.revision)
    const actual = pose(after, 'viewport-1')
    assert.equal(actual.fov, 47)
    for (const [key, expected] of Object.entries({ eye, target })) {
      assert.ok(
        expected.every((n, i) => Math.abs(actual[key][i] - n) < 1e-9),
        JSON.stringify(actual),
      )
    }
    results.push({ feature, ...actual })
  }
  await page.context().close()
  console.log(
    'PB03',
    JSON.stringify({
      id: panel.id,
      unmodified: 'view',
      destination: 'viewport-1',
      revision: before.revision,
      results,
    }),
  )
}

await run(async ({ open, dir }) => {
  const metrics = []
  for (const team of ['everlight', 'user']) {
    const page = await open(1440, 900)
    const url = page.url()
    let extra = 0
    page.context().on('page', () => extra++)
    await ready(page)
    page.setDefaultTimeout(12500)
    const read = async (name) =>
      JSON.parse(await readFile(new URL(name + '-' + team + '.json', kits), 'utf8')).boundPanels[0]
    const [a, b, c] = await Promise.all(['a', 'b', 'c'].map(read))
    const kit = writePanelKit([a, b, c])
    assert.ok(kit.ok)
    await importKit(page, kit.value)
    const trace = await place(page, a)
    const select = trace.getByLabel('대상 엔티티')
    await select.selectOption('Corona')
    assert.match(await trace.locator('[data-part=trace]').innerText(), /Corona/)
    await add(page, '콘솔')
    const consoleTool = tool(page, 'console-1')
    await click(consoleTool, '플레이 시작')
    await click(consoleTool, '0.1초 진행')
    await reveal(page, a.id + '-1')
    await checkSize(page, trace, a.id, dir, metrics)
    await add(page, '독립 플레이')
    await page.waitForFunction(() => window.editorMetrics().plays.live.some((p) => !p.loading))
    const before = (await stats(page)).plays.live.map((p) => p.id)
    const copies = await place(page, c)
    assert.equal(await button(copies, '최신판으로 재시작').count(), 0)
    const site = await place(page, b)
    await site.getByLabel('대상 구조물').selectOption('west-guard')
    const height = site.getByRole('textbox', { name: '높이 (m)', exact: true })
    const haze = site.getByRole('textbox', { name: '연무', exact: true })
    assert.equal(await height.inputValue(), '470')
    await height.fill('4.')
    assert.equal(await height.inputValue(), '4.')
    await haze.fill('4')
    assert.ok(await button(site, '적용').isDisabled())
    await click(site, '취소')
    assert.equal(await height.inputValue(), '470')
    await height.fill('512')
    await haze.fill('0.7')
    assert.ok(await button(site, '적용').isEnabled())
    await checkSize(page, site, b.id, dir, metrics)
    await button(site, '적용').press('Enter')
    await loaded(page, 1)
    await receipt(page, b.id + '-1', 1)
    assert.equal(await height.inputValue(), '512')
    assert.equal(await haze.inputValue(), '0.7')
    await reveal(page, c.id + '-1')
    await button(copies, '새로고침').press('Space')
    const restart = button(copies, '최신판으로 재시작')
    assert.equal(await restart.count(), before.length)
    await checkSize(page, copies, c.id, dir, metrics)
    await restart.first().click()
    await receipt(page, c.id + '-1', 1)
    await settle(page)
    assert.equal(await restart.count(), before.length - 1)
    const done = await stats(page)
    assert.deepEqual(
      done.plays.live.map((p) => p.id),
      before,
    )
    assert.equal(done.plays.live.filter((p) => p.revision === 1).length, 1)
    assert.equal(done.revision, 1)
    assert.equal(page.url(), url)
    assert.equal(extra, 0)
    console.log('PASS', team, 'input, keyboard apply, single live restart', done.panelSessions)
    await page.context().close()
    await camera(open, b)
  }
  await writeFile(join(dir, 'panels.json'), JSON.stringify(metrics, null, 2) + '\n')
})
