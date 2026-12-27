import assert from 'node:assert/strict'
import { derivePanel, editorPanels, exportKit } from '@everlight/editor/project'
import { ready, run, settle, stats } from './launch.mjs'
import { button, click, closeTool, download, drag, inputFile, reveal, shot, tool } from './actions.mjs'
import { importPanels, panelPicker } from './panels/composer-steps.mjs'

const profile = derivePanel(
  editorPanels.profiler,
  { id: 'short-profile', title: '간단 현황' },
  { kind: 'remove', id: 'views' },
  {
    kind: 'add',
    row: {
      id: 'clouds',
      kind: 'value',
      label: '구름량',
      binding: { source: 'parameter', field: 'environment.clouds' },
    },
  },
)
const photo = derivePanel(
  editorPanels.viewport,
  { id: 'photo', title: '사진' },
  { kind: 'remove', id: 'transport' },
)
const weather = derivePanel(editorPanels.ui, { id: 'weather-ui', title: '날씨 표시' })
const kit = exportKit({ definitions: [profile, photo, weather] })

await run(async ({ open, dir }) => {
  const page = await open(1550, 950)
  await ready(page)
  const url = page.url()
  let extraPages = 0
  page.context().on('page', () => extraPages++)
  const initial = await stats(page)
  await importPanels(page, kit.panels)
  const registered = await stats(page)
  assert.deepEqual(registered.workspace.objects, initial.workspace.objects)
  for (const panel of kit.panels) {
    assert.deepEqual(
      registered.notes.definitions.find((p) => p.id === panel.id),
      panel,
    )
  }

  const place = async ({ title, id, version }) => {
    const picker = await panelPicker(page)
    await click(picker, title + ' v' + version + ' 추가')
    await settle(page)
    const panel = tool(page, id + '-1')
    assert.equal(await panel.getAttribute('data-kind'), id)
    return panel
  }

  const summary = await place(profile)
  const checkSummary = async () => {
    await summary.getByText('편집 런타임', { exact: true }).waitFor()
    const text = await summary.innerText()
    assert.doesNotMatch(text, /출력 크기|그리기 호출/)
    assert.match(text, /구름량\s*0\.47/)
    assert.doesNotMatch(text, /normalized/)
  }
  await checkSummary()
  await shot(page, dir, 'short-profile')

  const view = await place(photo)
  const canvas = view.locator('canvas.scene')
  const checkView = async () => {
    await page.waitForFunction(() =>
      window.editorMetrics().views.some((v) => v.id === 'photo-1' && v.draws > 0),
    )
    await canvas.waitFor()
    assert.equal(await view.getByLabel('재생 위치').count(), 0)
    assert.equal(await view.getByLabel('장면 선택').count(), 1)
  }
  await checkView()
  const pose = async () => (await stats(page)).views.find((v) => v.id === 'photo-1').pose
  const before = await pose()
  await drag(page, canvas, 64, -8)
  assert.notDeepEqual(await pose(), before)
  await click(view, '경로 카메라로 복귀')
  await settle(page)
  assert.deepEqual(await pose(), before)
  await shot(page, dir, 'photo')

  const ui = await place(weather)
  await click(ui, 'UI 선언 편집')
  const area = ui.getByLabel('UI 선언 JSON')
  const data = JSON.parse(await area.inputValue())
  data[0].children[0].children[0].value = '현재 구름량'
  await area.fill(JSON.stringify(data))
  await click(ui, 'UI 적용')
  await ui.getByText('현재 구름량', { exact: true }).waitFor()
  assert.deepEqual(await download(page, dir, button(ui, 'UI 저장'), 'weather.ui.json'), data)
  await shot(page, dir, 'weather-ui')

  const saved = await download(page, dir, button(page, '배치 저장'), 'foundation.editor.json')
  assert.ok(!JSON.stringify(saved).includes('현재 구름량'))
  for (const panel of kit.panels) {
    const id = panel.id + '-1'
    const instance = saved.notes.tools.find((t) => t.id === id)
    assert.equal(instance.kind, panel.id)
    assert.equal(instance.version, panel.version)
    assert.equal(saved.workspace.objects.find((t) => t.id === id).kind, panel.base)
    assert.deepEqual(
      saved.notes.definitions.find((p) => p.id === panel.id),
      panel,
    )
  }

  await closeTool(page, 'weather-ui-1')
  for (const id of ['photo-1', 'short-profile-1']) {
    await reveal(page, id)
    await closeTool(page, id)
  }
  await page.waitForFunction(() => !window.editorMetrics().views.some((v) => v.id === 'photo-1'))
  assert.deepEqual((await stats(page)).workspace.objects, initial.workspace.objects)
  await inputFile(page, saved)
  await page.waitForFunction(() =>
    window.editorMetrics().workspace.objects.some((o) => o.id === 'short-profile-1'),
  )
  await reveal(page, 'short-profile-1')
  await checkSummary()
  await reveal(page, 'photo-1')
  await checkView()
  await reveal(page, 'weather-ui-1')
  await button(ui, 'UI 선언 편집').waitFor()
  const restored = await stats(page)
  assert.deepEqual(restored.workspace.objects, saved.workspace.objects)
  assert.equal(restored.revision, initial.revision)
  assert.equal(restored.pending, 0)
  assert.equal(page.url(), url)
  assert.equal(extraPages, 0)
  console.log('PASS public Foundation panels, camera, independent UI file and canvas restore', dir)
})
