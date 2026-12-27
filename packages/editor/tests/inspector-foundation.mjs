import assert from 'node:assert/strict'
import { ready, run, settle, stats } from './launch.mjs'
import { button, click, closeTool, download, field, inputFile, loaded, shot, tool } from './actions.mjs'

async function checkLayout(scope) {
  const problems = await scope.evaluate((root) => {
    const issues = []
    const visible = (selector) =>
      [...root.querySelectorAll(selector)].filter((el) => el.checkVisibility())
    // A scrollable list keeps offscreen rows mounted. Compare their painted areas.
    function bounds(element) {
      let { left, top, right, bottom } = element.getBoundingClientRect()
      for (let p = element.parentElement; p && p !== root; p = p.parentElement) {
        const style = getComputedStyle(p)
        const box = p.getBoundingClientRect()
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left)
          right = Math.min(right, box.right)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top)
          bottom = Math.min(bottom, box.bottom)
        }
      }
      return { left, top, right, bottom }
    }
    const buttons = visible('button')
    const rectangles = buttons.map(bounds)
    for (const [i, button] of buttons.entries()) {
      const name = button.ariaLabel || button.innerText
      if (button.querySelector('svg') && button.innerText.trim()) issues.push('icon + text: ' + name)
      const a = rectangles[i]
      for (let j = i + 1; j < buttons.length; j++) {
        const other = buttons[j]
        const b = rectangles[j]
        if (
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
        )
          issues.push('overlap: ' + name + ' / ' + (other.ariaLabel || other.innerText))
      }
    }
    for (const value of visible('.numeric output')) {
      const unit = value.nextElementSibling
      if (
        unit?.textContent &&
        value.getBoundingClientRect().right > unit.getBoundingClientRect().left + 1
      )
        issues.push('unit overlap: ' + unit.textContent)
      if (value.scrollWidth > value.clientWidth + 1) issues.push('value clipped: ' + value.textContent)
    }
    if (root.matches('.panel-composer')) {
      for (const node of [root, ...visible('header, .composer-properties, .inspector-body')]) {
        if (node.scrollWidth > node.clientWidth + 1) issues.push('overflow: ' + node.className)
      }
    }
    if (root.matches('.tool')) {
      const title = root.querySelector('.tool-heading .handle')
      if (!title?.innerText.trim() || title.querySelector('svg')) issues.push('inspector title')
      const inputs = visible('input[type=number]').map((el) => el.getBoundingClientRect())
      if (inputs.length < 2) issues.push('missing fields')
      for (const box of inputs.slice(1)) {
        if (Math.abs(box.left - inputs[0].left) > 1 || Math.abs(box.right - inputs[0].right) > 1)
          issues.push('misaligned fields')
      }
      for (const node of [root, ...visible('.inspector-body, .tool-heading')]) {
        if (node.scrollWidth > node.clientWidth + 1) issues.push('overflow: ' + node.className)
      }
    }
    return issues
  })
  assert.deepEqual(problems, [])
}

await run(async ({ open, dir }) => {
  const page = await open(1550, 950)
  await ready(page)
  const url = page.url()
  let extraPages = 0
  page.context().on('page', () => extraPages++)
  const picker = page.getByRole('dialog', { name: '도구 추가' })
  await checkLayout(tool(page, 'following'))
  await click(page, '도구 추가')
  await checkLayout(picker)
  const edit = button(picker, '인스펙터 v1 제작 열기')
  assert.equal(await edit.innerText(), '')
  assert.equal(await edit.locator('svg').count(), 1)
  await edit.click()
  const form = page.locator('.panel-composer[data-presentation=inspector]')
  const property = (name) => form.getByLabel(name, { exact: true })
  await property('패널 ID').fill('towercheck')
  await property('패널 이름').fill('구조물 점검')
  await click(form, '높이 선택')
  assert.equal(await property('구조물 속성').inputValue(), 'height')
  await property('표시 이름').fill('탑 높이')
  await click(form, '값 표시 배치')
  await property('연결 종류').selectOption('parameter')
  await property('월드 속성').selectOption('environment.clouds')
  await property('표시 이름').fill('구름 밀도')
  const preview = form.locator('[data-preview] [data-control]')
  await preview.filter({ hasText: '탑 높이' }).waitFor()
  await preview.filter({ hasText: '구름 밀도' }).waitFor()
  assert.equal((await stats(page)).revision, 0)
  await checkLayout(form)
  await shot(page, dir, 'inspector-composer')
  assert.equal(await preview.locator('[aria-label="탑 높이"]').inputValue(), '470')
  assert.equal(await preview.locator('[aria-label="탑 높이"]').isEditable(), false)
  await page.setViewportSize({ width: 390, height: 844 })
  await settle(page)
  await click(form, '탑 높이 선택')
  await click(form, '구름 밀도 선택')
  await checkLayout(form)
  await shot(page, dir, 'inspector-composer-390')
  await page.setViewportSize({ width: 1550, height: 950 })
  await settle(page)
  await click(form, '패널 저장')
  await click(picker, '구조물 점검 v1 추가')
  await settle(page)

  const id = 'towercheck-1'
  const panel = tool(page, id)
  const height = field(page, id, '탑 높이')
  const clouds = panel.locator('[data-control]').filter({ hasText: '구름 밀도' })
  assert.equal(await panel.getAttribute('data-inspector'), 'true')
  assert.match(await clouds.innerText(), /0\.47/)
  assert.equal(await height.inputValue(), '470')
  assert.equal(await field(page, 'following', '탑 높이').count(), 0)
  assert.doesNotMatch(await tool(page, 'following').innerText(), /구름 밀도/)
  await height.fill('512')
  assert.equal(await field(page, 'following').inputValue(), '470')
  await height.press('Enter')
  await loaded(page, 1)
  assert.equal(await field(page, 'following').inputValue(), '512')
  assert.equal(await field(page, 'pinned').inputValue(), '470')
  await click(panel, '현재 대상 고정')
  await button(panel, '고정 해제').waitFor()
  await checkLayout(panel)
  await click(panel, '도구 메뉴')
  const menu = page.getByRole('dialog').filter({ has: button(page, '도구 복제') })
  await checkLayout(menu)
  await click(menu, '닫기')
  await shot(page, dir, 'inspector-canvas')

  const saved = await download(page, dir, button(page, '배치 저장'), 'inspector.editor.json')
  assert.deepEqual(saved.workspace.objects.find((t) => t.id === id).target, {
    kind: 'feature',
    id: 'west-guard',
  })
  assert.equal(saved.notes.definitions.find((t) => t.id === 'towercheck').title, '구조물 점검')
  await closeTool(page, id)
  assert.equal(await panel.count(), 0)
  await inputFile(page, saved)
  await button(panel, '고정 해제').waitFor()
  await tool(page, 'view').getByLabel('장면 선택').selectOption('east-guard')
  await settle(page)
  assert.equal(await field(page, 'following').inputValue(), '470')
  assert.equal(await height.inputValue(), '512')
  assert.match(await clouds.innerText(), /0\.47/)
  assert.equal((await stats(page)).revision, 1)
  await click(panel, '전체 화면')
  await page.setViewportSize({ width: 320, height: 760 })
  await settle(page)
  await height.waitFor()
  await checkLayout(panel)
  await shot(page, dir, 'inspector-320')
  assert.equal(page.url(), url)
  assert.equal(extraPages, 0)
})
