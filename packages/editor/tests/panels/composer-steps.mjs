import assert from 'node:assert/strict'
import source from '../../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { ready, stats, settle } from '../launch.mjs'
import { add, button, click, loaded, reveal, shot, tool } from '../actions.mjs'
import { example, createGame, duplicateEntity, field, fill, select } from './steps.mjs'
import { openSheet } from './canvas-steps.mjs'
export const lab = { id: 'vitals', title: '체력 실험실' }
export const dialog = (page) => page.getByRole('dialog', { name: '패널 제작' })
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
export async function openComposer(page, title, version = 1) {
  await click(page, '도구 추가')
  await click(picker(page), title ? title + ' v' + version + ' 제작 열기' : '새 패널 만들기')
  const c = dialog(page)
  await c.waitFor()
  return c
}
export async function buildLab(page, dir, names = example) {
  const c = await openComposer(page)
  await fill(c, '패널 이름', lab.title)
  await fill(c, '패널 ID', lab.id)
  await click(c, '엔티티 입력 추가')
  await select(c, '미리볼 엔티티', names.owner)
  const original = await stats(page)
  const row = async (kind, title, source) => {
    await click(c, kind + ' 배치')
    await fill(c, '표시 이름', title)
    await select(c, '연결 종류', source)
    if (source === 'initial' || source === 'runtime') await select(c, '컴포넌트', names.field)
    else if (source === 'event') await select(c, '이벤트', names.trigger)
  }
  await row('숫자 입력', '초기 체력', 'initial')
  await fill(c, '최솟값', 0)
  await fill(c, '최댓값', 200)
  await select(c, '연결 종류', 'runtime')
  await c.getByText(/읽기 전용 값은/).waitFor()
  assert.ok(await button(c, '패널 저장').isDisabled())
  assert.equal(await field(c, '초기 체력').inputValue(), '100')
  await shot(page, dir, 'composer-invalid')
  await click(c, '제작 실행 취소')
  assert.equal(await field(c, '연결 종류').inputValue(), 'initial')
  await row('값 표시', '현재 체력', 'runtime')
  await row('진행 막대', '남은 체력', 'runtime')
  await row('버튼', '피해', 'event')
  await row('버튼', '재시작', 'restart')
  await fill(c, '너비 칸', 6)
  await click(c, '피해 선택')
  await fill(c, '너비 칸', 6)
  assert.ok(await button(c, '피해').isDisabled())
  assert.ok(await button(c, '재시작').isDisabled())
  assert.equal((await stats(page)).playback.inputs, 0)
  assert.equal((await stats(page)).revision, original.revision)
  assert.equal((await stats(page)).layoutRevision, original.layoutRevision)
  assert.equal((await stats(page)).pending, 1)
  await shot(page, dir, 'composer-ready')
  await click(c, '패널 저장')
  await picker(page).getByRole('status').waitFor()
  assert.equal((await stats(page)).pending, 0)
  await click(picker(page), lab.title + ' v1 추가')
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
export async function revise(page, dir) {
  const c = await openComposer(page, lab.title)
  await click(c, '현재 체력 선택')
  await fill(c, '표시 이름', '현재 수치')
  await click(c, '값 표시 배치')
  await fill(c, '표시 이름', '이름')
  await select(c, '연결 종류', 'identity')
  assert.equal(await field(c, '저장 방식').inputValue(), 'version')
  await shot(page, dir, 'v2')
  await click(c, '패널 저장')
  await click(picker(page), lab.title + ' v2 추가')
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
