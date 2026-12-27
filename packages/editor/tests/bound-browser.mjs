import assert from 'node:assert/strict'
import { ui } from 'everlight-engine/ui'
import { defineBoundPanel, panelPorts, writePanelKit } from '../src/panels.ts'
import { run, ready, settle, stats } from './launch.mjs'
import { click, tool, closeTool, shot, download, inputFile, button } from './actions.mjs'
import { library } from './panels/canvas-steps.mjs'

const take = (r) => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function probe(alias) {
  const id = 'probe-' + alias
  const plan = { reads: { [alias]: { op: 'document.revision' } } }
  const tool = ui.tool({
    id,
    version: 1,
    ...take(panelPorts(plan)),
    body: ui.text('result', ui.input(alias, 'value')),
  })
  const bundle = take(
    ui.pack([ui.ref('lab', id, 1)], { catalog: { lab: [tool] }, releases: { lab: '1' } }),
  )
  return take(
    defineBoundPanel({
      kind: 'everlight.panel',
      schema: 1,
      plan,
      id,
      version: 1,
      title: id,
      size: [320, 240],
      bundle,
    }),
  )
}
export async function importKit(page, kit) {
  const dialog = await library(page)
  await click(dialog, '패널 공유')
  await dialog
    .getByLabel('패널 공유 파일')
    .setInputFiles({
      name: 'sample.library.json',
      mimeType: 'application/json',
      buffer: Buffer.from(kit),
    })
  await dialog.getByText('가져오기 검토', { exact: true }).waitFor()
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  await click(dialog, '닫기')
  await settle(page)
}
export async function place(page, panel) {
  await click(page, '도구 추가')
  await click(
    page.getByRole('dialog', { name: '도구 추가' }),
    panel.title + ' v' + panel.version + ' 추가',
  )
  await settle(page)
  const result = tool(page, panel.id + '-1')
  await result.locator('.bound-panel [data-part]').first().waitFor({ state: 'attached' })
  return result
}
export async function testProbe({ open, dir }) {
  const page = await open()
  await ready(page)
  const first = await stats(page)
  const probes = ['original', 'alias'].map(probe)
  await importKit(page, take(writePanelKit(probes)))
  for (const panel of probes) {
    const elem = await place(page, panel)
    assert.equal(await elem.locator('[data-part=result]').innerText(), String(first.revision))
  }
  await shot(page, dir, 'two-aliases')
  const saved = await download(page, dir, button(page, '배치 저장'), 'panel.editor.json')
  const data = saved
  const next = await open()
  await ready(next)
  await inputFile(next, data)
  await settle(next)
  for (const panel of probes) {
    const id = panel.id + '-1'
    const elem = tool(next, id)
    await elem.locator('[data-part=result]').waitFor({ state: 'attached' })
    assert.equal(await elem.locator('[data-part=result]').innerText(), String(first.revision))
    await closeTool(next, id)
    assert.equal((await stats(next)).panelSessions[id], undefined)
  }
  console.log('PASS renamed document ports, live registration, independent profile restore and teardown')
}
if (process.argv[1].endsWith('/bound-browser.mjs')) await run(testProbe)
