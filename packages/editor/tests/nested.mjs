import assert from 'node:assert/strict'
import { run, ready, settle, stats } from './launch.mjs'
import { field, inputFile, shot, reveal, tool, click } from './actions.mjs'

await run(async ({ open, dir, save }) => {
  const page = await open(1440, 900, '&lifetime')
  await ready(page)
  const original = await stats(page)
  const canvas = await tool(page, 'view').locator('canvas').elementHandle()
  const data = structuredClone(original.workspace)
  const outer = data.layout.children[1]
  const inner = { kind: 'canvas', children: [] }
  outer.content = { kind: 'tabs', active: 0, children: [outer.content, inner, { ref: 'spare' }] }
  data.objects.push({ ...data.objects[0], id: 'spare' })
  for (let i = 0; i < 124; i++) {
    const id = 'distant-' + i
    data.objects.push({ ...data.objects[1], id })
    inner.children.push({
      position: [(i % 12) * 470, Math.floor(i / 12) * 380],
      size: [310, 350],
      content: { ref: id },
    })
  }
  await inputFile(page, data)
  await page.waitForFunction(() => window.editorMetrics().workspace.objects.length === 128)
  await settle(page)
  const initial = await stats(page)
  const count = () => page.locator('[data-tool]').count()
  assert.equal(await count(), 3, 'the inactive tab must not mount 124 inspectors')
  assert.equal(initial.created, 1, 'invisible viewport must not allocate a new GPU renderer')
  await field(page, 'following').fill('528')
  await reveal(page, 'distant-123')
  const distant = tool(page, 'distant-123')
  await distant.waitFor({ timeout: 3000 })
  const hit = await distant.evaluate((el) => {
    const b = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
  })
  assert.equal(hit, true, 'search centers a leaf inside a nested canvas')
  const active = await count()
  assert.ok(active <= 5)
  await shot(page, dir, 'nested-result')
  await reveal(page, 'following')
  assert.equal(await field(page, 'following').inputValue(), '528')
  assert.equal((await stats(page)).created, 1)
  await field(page, 'following').press('Escape')
  await reveal(page, 'spare')
  await page.waitForFunction(() =>
    window.editorMetrics().views.some((v) => v.id === 'spare' && v.draws > 0),
  )
  const second = await tool(page, 'spare').locator('canvas').elementHandle()
  const live = await second.evaluate((el) => window.listenerProbe(el))
  assert.ok(live >= 7)
  await reveal(page, 'following')
  await page.waitForFunction(() =>
    window.editorMetrics().views.some((v) => v.id === 'spare' && !v.visible),
  )
  await reveal(page, 'spare')
  assert.ok(await second.evaluate((el) => el.isConnected))
  assert.equal(await second.evaluate((el) => window.listenerProbe(el)), live)
  await click(tool(page, 'spare'), '도구 메뉴')
  await click(page.getByRole('dialog'), '도구 닫기')
  await page.waitForFunction(() => window.editorMetrics().released === 1)
  assert.equal(await second.evaluate((el) => window.listenerProbe(el)), 0)
  await reveal(page, 'view')
  await settle(page)
  assert.equal(await canvas.evaluate((el) => el.isConnected), true)
  const end = await stats(page)
  for (const key of ['loops', 'compiles', 'installations', 'revision', 'subscriptions'])
    assert.equal(end[key], original[key])
  await save('report', { initial, active, live, end })
  console.log('PASS nested focus, inactive tabs, preserved inputs, GPU reuse and disposal', active)
})
