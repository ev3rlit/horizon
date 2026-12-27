// Integration harness only. The panel itself is the independently exported library file.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { ready, run, settle, stats } from '../../../../packages/editor/tests/launch.mjs'
import {
  add,
  button,
  click,
  download,
  inputFile,
  loaded,
  reveal,
  shot,
  tool,
} from '../../../../packages/editor/tests/actions.mjs'
import { library } from '../../../../packages/editor/tests/panels/canvas-steps.mjs'

const kit = fileURLToPath(new URL('./evidence/panels/spire-weather.library.json', import.meta.url))
const id = 'spire-weather-1'
await run(async ({ open, dir, save }) => {
  const page = await open(1536, 940)
  await ready(page)
  const initial = await stats(page)
  const url = page.url()
  const dialog = await library(page)
  await click(dialog, '패널 공유')
  await dialog.getByLabel('패널 공유 파일', { exact: true }).setInputFiles(kit)
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  await click(dialog, '닫기')
  assert.deepEqual((await stats(page)).workspace.objects, initial.workspace.objects)
  await add(page, '첨탑과 하늘 v1')
  const panel = tool(page, id)
  const reading = (label) => panel.getByLabel(label, { exact: true }).innerText()
  const height = await reading('선택 높이')
  const clouds = await reading('구름량')
  assert.equal(height, '470 m')
  assert.equal(clouds, '0.47')
  await reveal(page, 'view')
  const targets = []
  for (const target of ['east-guard', 'west-guard']) {
    await tool(page, 'view').getByLabel('장면 선택').selectOption(target)
    await settle(page)
    const state = await stats(page)
    assert.equal(state.targets[id], target)
    assert.equal(state.revision, 0)
    targets.push(target)
  }
  await reveal(page, id)
  const haze = panel.getByLabel('안개', { exact: true })
  assert.equal(await haze.inputValue(), '1')
  await haze.fill('0.6')
  assert.equal((await stats(page)).revision, 0)
  await click(panel, '변경 취소')
  assert.equal(await haze.inputValue(), '1')
  await haze.fill('0.7')
  await click(panel, '변경 적용')
  await loaded(page, 1)
  assert.equal(await haze.inputValue(), '0.7')
  await shot(page, dir, 'spire-weather')
  await haze.fill('0.6')
  await click(page, '게임 실행 취소')
  await loaded(page, 2)
  await panel.getByText(/revision.conflict/).waitFor()
  assert.equal(await button(panel, '변경 적용').isDisabled(), true)
  await click(panel, '변경 취소')
  assert.equal(await haze.inputValue(), '1')
  const layout = await download(page, dir, button(page, '배치 저장'), 'audit.editor.json')
  assert.equal(page.url(), url)
  const other = await open(1536, 940)
  await ready(other)
  await inputFile(other, layout)
  await other.waitForFunction(
    (id) => window.editorMetrics().workspace.objects.some((o) => o.id === id),
    id,
  )
  await reveal(other, id)
  await settle(other)
  const restored = await stats(other)
  assert.equal(restored.revision, 0)
  assert.equal(restored.targets[id], 'west-guard')
  assert.deepEqual(restored.workspace.objects, layout.workspace.objects)
  const def = restored.notes.definitions.find((p) => p.id === 'spire-weather')
  assert.ok(def && !def.adapter && !def.presentation && !def.derivedFrom)
  assert.equal(await tool(other, id).getByLabel('선택 높이').innerText(), height)
  await save('audit', {
    id,
    height,
    clouds,
    originalTarget: initial.targets.following,
    restoredTarget: restored.targets[id],
    targets,
    rows: def.parts.map((p) => p.row.id),
    revision: restored.revision,
  })
  console.log('PASS independent declaration, draft, commit, stale edit and layout in a new profile')
})
