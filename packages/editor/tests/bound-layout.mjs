// PX04 exercises the editor's actual object menu, renderer and file picker.
// Run with no arguments for the bridge probe, or with independent .library.json kits.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { ui } from 'everlight-engine/ui'
import { defineBoundPanel, writePanelKit } from '../src/panels.ts'
import { readKit } from '../src/panels/library.ts'
import { source, take } from './bound-sample.ts'
import { importKit, place } from './bound-browser.mjs'
import { click, button, tool, shot, inputFile, download, closeTool, field, loaded } from './actions.mjs'
import { run, ready, settle, stats } from './launch.mjs'

// Reissue the author's exact declaration at a different version, without changing its plan.
function nextEdition(panel) {
  const {
    catalog,
    manifest,
    providers,
    roots: [root],
  } = structuredClone(panel.bundle)
  const version = panel.version + 1
  const tool = catalog[root.pkg].find((def) => def.id === root.id && def.version === root.version)
  tool.version = version
  const releases = Object.fromEntries(Object.entries(manifest).map(([pkg, r]) => [pkg, r.version]))
  const bundle = take(ui.pack([{ ...root, version }], { catalog, releases, providers }))
  return take(defineBoundPanel({ ...panel, version, bundle }))
}
const files = process.argv.slice(2)
const inputs = []
for (const file of files) {
  const data = readKit(JSON.parse(await readFile(file, 'utf8')))
  assert.ok(data.boundPanels?.length)
  inputs.push(...data.boundPanels)
}
if (!files.length) inputs.push(source())

async function menu(page, id) {
  await click(tool(page, id), '도구 메뉴')
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  return dialog
}
async function act(page, id, label, field, value) {
  const dialog = await menu(page, id)
  if (field) await dialog.getByLabel(field, { exact: true }).selectOption(value)
  await click(dialog, label)
  await dialog.waitFor({ state: 'hidden' })
  await settle(page)
}
const fits = async (page) => {
  await click(page, '전체 배치 맞춤')
  await settle(page)
}
function intact(state, initial) {
  for (const t of initial.workspace.objects)
    assert.deepEqual(
      state.workspace.objects.find((o) => o.id === t.id),
      t,
    )
  assert.equal(state.targets.pinned, initial.targets.pinned)
}
async function runLayout({ open, dir, save }, panel, index) {
  const page = await open(1440, 900)
  const url = page.url()
  await ready(page)
  const initial = await stats(page)
  const next = nextEdition(panel)
  await importKit(page, take(writePanelKit([panel, next])))
  const first = await place(page, panel)
  const id = panel.id + '-1'
  const copy = panel.id + '-2'
  assert.equal(await first.getAttribute('data-renderer'), 'bound')
  const entity = first.getByLabel('대상 엔티티', { exact: true })
  const structure = first.getByLabel('대상 구조물', { exact: true })
  if (await entity.count()) await entity.selectOption('Corona')
  if (await structure.count()) await structure.selectOption('west-guard')
  await fits(page)
  // Advance an unrelated document field to mark this live instance's counters.
  const pin = field(page, 'pinned')
  await pin.fill('480')
  await pin.press('Enter')
  await loaded(page, 1)
  await settle(page)
  const height = first.getByLabel('높이 (m)', { exact: true })
  const edit = !!panel.plan.edit
  if (edit) {
    assert.equal(await height.inputValue(), '470')
    await height.fill('539')
  }
  const before = (await stats(page)).panelSessions[id]
  assert.equal(before.active, true)
  const read = Object.keys(before.reads).find((name) => before.reads[name] > 1)
  assert.ok(read, 'A previous observation is required to detect an unintended remount')
  await act(page, id, '도구 복제')
  await fits(page)
  const duplicate = tool(page, copy)
  await duplicate.locator('.bound-panel [data-part]').first().waitFor({ state: 'attached' })
  // Duplicate initially covers the original in a tab. Its observer stays live without a DOM subscriber.
  const hidden = (await stats(page)).panelSessions[id]
  assert.equal(hidden.active, true)
  assert.equal(hidden.subscribers, 0)
  await act(page, copy, '캔버스로 분리')
  await fits(page)
  if (edit) {
    const other = duplicate.getByLabel('높이 (m)', { exact: true })
    assert.equal(await other.inputValue(), '470')
    await other.fill('612')
    assert.equal(await height.inputValue(), '539')
  }
  const created = await stats(page)
  assert.equal(created.panelSessions[copy].active, true)
  assert.equal(created.panelSessions[id].subscribers, 1)
  assert.equal(created.panelSessions[copy].subscribers, 1)
  await act(page, id, '오른쪽에 도킹', '도킹 기준', 'view')
  await fits(page)
  const docked = await stats(page)
  const tile = docked.workspace.layout.children.find(
    (t) => t.content.kind === 'split' && t.content.children[0].ref === 'view',
  )
  assert.equal(tile.content.children[1].ref, id)
  await act(page, id, '도구 탭으로 분리')
  const detached = await stats(page)
  assert.notEqual(detached.activeTab, initial.activeTab)
  assert.equal(detached.panelSessions[id].subscribers, 1)
  if (edit) assert.equal(await height.inputValue(), '539')
  await act(page, id, '선택한 탭에 넣기', '이동할 탭', initial.activeTab)
  await fits(page)
  const moved = await stats(page)
  assert.equal(moved.activeTab, initial.activeTab)
  for (const state of [created, docked, detached, moved]) {
    intact(state, initial)
    assert.ok(state.panelSessions[id].reads[read] >= before.reads[read])
    assert.equal(state.panelSessions[id].requests, 0)
  }
  if (edit) assert.equal(await height.inputValue(), '539')
  const dialog = await menu(page, copy)
  await dialog.getByText('패널 교체', { exact: true }).click()
  await dialog.getByLabel('교체할 패널').selectOption(next.id + '@' + next.version)
  await click(dialog, '패널 교체 적용')
  await settle(page)
  await fits(page)
  const changed = await stats(page)
  assert.deepEqual(changed.workspace, moved.workspace)
  assert.equal(await duplicate.getAttribute('data-version'), String(next.version))
  assert.equal(await first.getAttribute('data-version'), String(panel.version))
  assert.equal(changed.panelSessions[copy].subscribers, 1)
  if (edit) {
    assert.equal(await duplicate.getByLabel('높이 (m)', { exact: true }).inputValue(), '470')
    assert.equal(await height.inputValue(), '539')
  }
  const saved = await download(page, dir, button(page, '배치 저장'), index + '.editor.json')
  assert.equal(saved.version, 3)
  assert.deepEqual(saved.notes.boundPanels, [panel, next])
  await shot(page, dir, index + '-placed')
  assert.equal(page.url(), url)
  assert.equal(page.context().pages().length, 1)
  for (const key of [id, copy]) {
    await fits(page)
    await closeTool(page, key)
    assert.equal((await stats(page)).panelSessions[key], undefined)
  }
  const closed = await stats(page)
  assert.deepEqual(closed.panelSessions, {})
  assert.equal(closed.subscriptions, initial.subscriptions)
  intact(closed, initial)
  await page.context().close()

  const fresh = await open(1440, 900)
  await ready(fresh)
  assert.equal((await stats(fresh)).notes.boundPanels, undefined)
  await inputFile(fresh, saved)
  await settle(fresh)
  await fits(fresh)
  const restored = await stats(fresh)
  assert.deepEqual(restored.workspace, saved.workspace)
  assert.deepEqual(restored.notes, saved.notes)
  for (const [key, version] of [
    [id, panel.version],
    [copy, next.version],
  ]) {
    assert.equal(await tool(fresh, key).getAttribute('data-version'), String(version))
    assert.equal(restored.panelSessions[key].subscribers, 1)
    assert.equal(restored.panelSessions[key].requests, 0)
    if (edit)
      assert.equal(await tool(fresh, key).getByLabel('높이 (m)', { exact: true }).inputValue(), '470')
  }
  assert.equal(fresh.url(), url)
  assert.equal(fresh.context().pages().length, 1)
  await shot(fresh, dir, index + '-restored')
  const result = {
    id: panel.id,
    versions: [panel.version, next.version],
    read,
    observations: [
      before.reads[read],
      docked.panelSessions[id].reads[read],
      detached.panelSessions[id].reads[read],
      moved.panelSessions[id].reads[read],
    ],
    drafts: edit,
    closedSubscriptions: closed.subscriptions - initial.subscriptions,
    sameLayout: true,
    sameNotes: true,
  }
  await save('layout-' + index, result)
  await fresh.context().close()
  console.log('PX04', JSON.stringify(result))
  return result
}
await run(async (ctx) => {
  const results = []
  for (const [i, panel] of inputs.entries()) results.push(await runLayout(ctx, panel, i))
  await ctx.save('accepted', results)
})
