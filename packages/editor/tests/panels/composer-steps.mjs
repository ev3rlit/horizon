import assert from 'node:assert/strict'
import { definePanel, derivePanel, exportKit } from '@everlight/editor/project'
import source from '../../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { ready, stats, settle } from '../launch.mjs'
import { add, button, click, loaded, reveal, shot, tool } from '../actions.mjs'
import { example, createGame, duplicateEntity, field, fill, select } from './steps.mjs'
import { openSheet, library } from './canvas-steps.mjs'
export const lab = { id: 'vitals', title: '체력 실험실' }
export const picker = (page) => page.getByRole('dialog', { name: '도구 추가' })
export const labTool = (page, index = 1) => tool(page, lab.id + '-' + index)
export async function emptyBrowser(open, name = '새 게임', width = 1570) {
  const page = await open(width, 956, '&project=open')
  page.setDefaultTimeout(10000)
  const { simulation, ...world } = source
  await page.getByLabel('프로젝트 월드 파일').setInputFiles({
    name: name + '.world.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...world, name })),
  })
  await ready(page)
  return page
}
export async function makeGame(page, dir, names = example) {
  const views = await openSheet(page, 'Gameplay')
  const { revision } = await createGame(page, dir, names, views, false)
  await reveal(page, views.tree)
  const tree = tool(page, views.tree)
  await duplicateEntity(page, tree, names.other, revision)
  await click(tree, names.owner + ' 선택')
  await settle(page)
  return { views, revision: revision + 1 }
}
export async function startGame(page, views, names = example, dir) {
  await reveal(page, views.live)
  const run = tool(page, views.live)
  await click(run, '플레이 시작')
  await page.waitForFunction(() => window.editorMetrics().playback.playing)
  const read = field(run, names.owner + ' ' + names.field + ' 실행값')
  assert.equal(await read.textContent(), '100')
  await reveal(page, views.console)
  const terminal = tool(page, views.console)
  await select(terminal, '이벤트', names.trigger)
  await click(terminal, '이벤트 전달')
  await reveal(page, views.live)
  assert.equal(await read.textContent(), '80')
  assert.equal((await stats(page)).playback.inputs, 1)
  if (dir) await shot(page, dir, 'baseline-80')
  await click(run, '실행 재시작')
  assert.equal(await read.textContent(), '100')
  assert.equal((await stats(page)).playback.inputs, 0)
}
// Exercise the public declarations and the same file import used by projects.
export async function importPanels(page, definitions, bindings = {}) {
  const dialog = await library(page)
  await click(dialog, '패널 공유')
  await field(dialog, '패널 공유 파일').setInputFiles({
    name: 'project.library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exportKit({ definitions }))),
  })
  await dialog.getByText('가져오기 검토', { exact: true }).waitFor()
  for (const [label, value] of Object.entries(bindings)) await select(dialog, label, value)
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  await click(dialog, '닫기')
  await settle(page)
}
export async function panelPicker(page) {
  await click(page, '도구 추가')
  const tools = picker(page)
  await tools.waitFor()
  assert.equal(await tools.getByRole('button', { name: /새 패널 만들기|제작 열기/ }).count(), 0)
  assert.equal(await tools.locator('.tool-picker button:has(svg)').count(), 0)
  return tools
}
const runtime = { source: 'runtime', component: example.field, input: 'target' }
const current = { id: 'current', kind: 'value', label: '현재 체력', binding: runtime }
export const vitals = definePanel({
  ...lab,
  inputs: ['target'],
  rows: [
    {
      id: 'initial',
      kind: 'number',
      label: '초기 체력',
      min: 0,
      max: 200,
      binding: { ...runtime, source: 'initial' },
    },
    current,
    { id: 'remaining', kind: 'progress', label: '남은 체력', min: 0, max: 100, binding: runtime },
    {
      id: 'damage',
      kind: 'button',
      width: 6,
      label: '피해',
      binding: { source: 'event', field: example.trigger, input: 'target', payload: 1 },
    },
    { id: 'restart', kind: 'button', width: 6, label: '재시작', binding: { source: 'restart' } },
  ],
})
export const revisedVitals = derivePanel(
  vitals,
  { ...lab, version: 2 },
  { kind: 'replace', row: { ...current, label: '현재 수치' } },
  {
    kind: 'add',
    row: { id: 'name', kind: 'value', label: '이름', binding: { source: 'identity', input: 'target' } },
  },
)
export async function buildLab(page, dir) {
  const original = await stats(page)
  await importPanels(page, [vitals])
  assert.equal((await stats(page)).playback.inputs, 0)
  assert.equal((await stats(page)).revision, original.revision)
  assert.equal((await stats(page)).pending, 0)
  const tools = await panelPicker(page)
  await tools.getByRole('searchbox').fill(lab.title)
  await button(tools, lab.title + ' v1 추가').waitFor()
  await shot(page, dir, 'completed-panels')
  await click(tools, lab.title + ' v1 추가')
  await settle(page)
}
export const reading = async (panel) => Number(await field(panel, '현재 체력').textContent())
export async function attachTwice(page, dir, names = example) {
  const a = labTool(page),
    b = labTool(page, 2)
  await select(a, '대상 엔티티', names.owner)
  await add(page, lab.title + ' v1')
  await select(b, '대상 엔티티', names.other)
  assert.equal(await reading(a), 100)
  assert.equal(await reading(b), 100)
  await click(a, '피해')
  const after = await stats(page)
  assert.equal(await reading(a), 80)
  assert.equal(await reading(b), 100)
  assert.equal(await field(a, '남은 체력').evaluate((e) => e.value), 80)
  assert.equal(await field(a, '초기 체력').inputValue(), '100')
  assert.equal(after.playback.inputs, 1)
  assert.equal(after.playback.recent.filter((x) => x.kind === 'input').length, 1)
  assert.equal(after.playback.recent.find((x) => x.kind === 'input').entity, names.owner)
  await shot(page, dir, 'isolated')
  await click(b, '재시작')
  assert.equal(await reading(a), 100)
  assert.equal(await reading(b), 100)
  assert.equal((await stats(page)).playback.inputs, 0)
  return { values: [80, 100], after: after.playback, restored: (await stats(page)).playback }
}
export async function revise(page, dir, names = example) {
  await importPanels(page, [revisedVitals], {
    [lab.id + '@2 · 컴포넌트 ' + example.field]: names.field,
    [lab.id + '@2 · 이벤트 ' + example.trigger]: names.trigger,
  })
  await add(page, lab.title + ' v2')
  await shot(page, dir, 'v2')
  const m = await stats(page)
  assert.deepEqual(
    m.notes.definitions.filter((d) => d.id === lab.id).map((d) => d.version),
    [1, 2],
  )
  return tool(page, m.workspace.objects.at(-1).id)
}
export async function checkInitial(page, revision) {
  const a = labTool(page),
    b = labTool(page, 2)
  await fill(a, '초기 체력', 230)
  assert.ok(await button(a, '변경 적용').isDisabled())
  await fill(a, '초기 체력', 115)
  await click(a, '변경 적용')
  await loaded(page, revision + 1)
  assert.equal(await field(a, '초기 체력').inputValue(), '115')
  assert.equal(await field(b, '초기 체력').inputValue(), '100')
  assert.equal(await reading(a), 100)
  await click(page, '게임 실행 취소')
  await loaded(page, revision + 2)
  assert.equal(await field(a, '초기 체력').inputValue(), '100')
}
