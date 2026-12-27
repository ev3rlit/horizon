import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { settle, stats } from '../launch.mjs'
import { button, click, reveal, shot, tool } from '../actions.mjs'
import { example, alternate, field, select } from './steps.mjs'
import { library, copySheet, sheetIds, showSheet } from './canvas-steps.mjs'
import { makeGame, startGame, buildLab, attachTwice, reading, revise } from './composer-steps.mjs'
export const sheet = '실험실 화면'
export const stamp = (dir, name, data) =>
  writeFile(join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n')
export async function folders(dir) {
  const a = join(dir, 'A'),
    b = join(dir, 'B')
  await Promise.all([mkdir(a), mkdir(b)])
  return { a, b }
}
export function checkSource(game, names) {
  assert.deepEqual(
    game.simulation.game.entities.map((e) => [e.id, e.components[0].id, e.components[0].initial]),
    [names.owner, names.other].map((n) => [n, names.field, 100]),
  )
  assert.equal(game.simulation.game.entities[0].rules[0].id, names.rule)
  assert.ok(!('notes' in game) && !('workspace' in game))
}
async function locate(page, id) {
  if (!(await tool(page, id).isVisible())) await reveal(page, id)
  return tool(page, id)
}
export async function checkPair(page, dir, names, stage, { start = true, reset = true } = {}) {
  const ids = await sheetIds(page)
  const first = ids['vitals-1'],
    second = ids['vitals-2']
  assert.ok(first && second && first !== second)
  if (start) {
    const before = await stats(page)
    assert.equal(before.playback.subscriptions, 0)
    assert.equal(before.playback.playing, false)
    await reveal(page, ids.live)
    await click(tool(page, ids.live), '플레이 시작')
    await page.waitForFunction(() => window.editorMetrics().playback.playing)
  }
  await reveal(page, first)
  const a = tool(page, first)
  assert.equal(await field(a, '대상 엔티티').inputValue(), names.owner)
  assert.equal(await field(a, '초기 체력').inputValue(), '100')
  assert.equal(await reading(a), 100)
  await click(a, '피해')
  assert.equal(await reading(a), 80)
  const b = await locate(page, second)
  assert.equal(await field(b, '대상 엔티티').inputValue(), names.other)
  assert.equal(await reading(b), 100)
  const m = await stats(page)
  const inputs = m.playback.recent.filter((t) => t.kind === 'input')
  assert.equal(m.playback.inputs, 1)
  assert.equal(m.playback.subscriptions, 2)
  assert.deepEqual(
    inputs.map((t) => [t.entity, t.name]),
    [[names.owner, names.trigger]],
  )
  await shot(page, dir, stage)
  const report = {
    ids,
    revision: m.revision,
    targets: [names.owner, names.other],
    values: [80, 100],
    playback: m.playback,
  }
  if (reset) {
    await click(b, '재시작')
    assert.equal(await reading(b), 100)
    assert.equal(await reading(await locate(page, first)), 100)
    report.reset = (await stats(page)).playback
    assert.equal(report.reset.inputs, 0)
  }
  await stamp(dir, stage, report)
  return ids
}
export async function buildA(page, dir) {
  const { views, revision } = await makeGame(page, dir)
  await startGame(page, views, example, dir)
  await buildLab(page, dir)
  await attachTwice(page, dir)
  const dialog = await copySheet(page, 'field-kit', sheet)
  await shot(page, dir, 'derived')
  await showSheet(page, dialog)
  const m = await stats(page)
  assert.deepEqual(m.notes.recipes.at(-1).base, { id: 'gameplay', version: 1 })
  await checkPair(page, dir, example, 'before-save', { start: false, reset: false })
  assert.equal((await stats(page)).revision, revision)
  return revision
}
export async function sharing(page) {
  const dialog = await library(page)
  await click(dialog, '패널 공유')
  return dialog
}
export async function exportA(page, dir, saveFile) {
  const dialog = await sharing(page)
  await select(dialog, '내보낼 항목', 'canvas:field-kit@1')
  await shot(page, dir, 'share')
  let json
  for (const format of ['json', 'yaml']) {
    const path = join(dir, 'everlight.library.' + format)
    await saveFile(button(dialog, '공유 ' + format.toUpperCase() + ' 내보내기'), path)
    const text = await readFile(path, 'utf8')
    assert.ok(
      !/Player|Enemy|Project A|\.world\.|session|userData|sha256:|playback|\/Users\/|mappings|assignments|revision/i.test(
        text,
      ),
    )
    const data = parse(text)
    assert.equal(data.kind, 'everlight.library')
    assert.equal(data.panels.length, 1)
    assert.equal(data.canvases.length, 1)
    assert.deepEqual(data.inputs[0].ports, { 'vitals-1-target': 'entity', 'vitals-2-target': 'entity' })
    assert.deepEqual(data.requires.canvases, [{ id: 'gameplay', version: 1 }])
    if (json) assert.deepEqual(data, json)
    else json = data
  }
  await click(dialog, '닫기')
  return json
}
export async function mapFields(dialog, canvas = 'field-kit', event = 'damage') {
  for (const [name, value] of Object.entries({
    'vitals@1 · 컴포넌트 Health': alternate.field,
    ['vitals@1 · 이벤트 ' + event]: alternate.trigger,
    [canvas + '@1 · 엔티티 vitals-1-target']: alternate.owner,
    [canvas + '@1 · 엔티티 vitals-2-target']: alternate.other,
  }))
    await select(dialog, name, value)
}
export async function importB(page, dir, source) {
  const original = await stats(page)
  assert.equal(original.notes.definitions, undefined)
  const dialog = await sharing(page)
  const input = field(dialog, '패널 공유 파일')
  const kit = parse(await readFile(source, 'utf8'))
  const bad = async (value, code) => {
    await input.setInputFiles({
      name: 'bad.library.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    })
    await dialog.getByRole('alert').getByText(new RegExp(code)).waitFor()
  }
  await bad({ ...kit, version: 42 }, 'library.version')
  await bad({ ...kit, panels: [] }, 'package.extension')
  await shot(page, dir, 'missing')
  assert.deepEqual((await stats(page)).notes, original.notes)
  await input.setInputFiles(source)
  await dialog.getByText('미연결 4개', { exact: true }).waitFor()
  assert.ok(await button(dialog, '공유 선언 등록').isDisabled())
  await shot(page, dir, 'review')
  await mapFields(dialog)
  await shot(page, dir, 'mapped')
  assert.deepEqual((await stats(page)).notes, original.notes)
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  await showSheet(page, dialog)
  assert.deepEqual((await stats(page)).notes.definitions, kit.panels)
  const ids = await checkPair(page, dir, alternate, 'rebound')
  const v2 = await revise(page, dir, alternate)
  await select(v2, '대상 엔티티', alternate.owner)
  assert.equal(await field(v2, '이름').textContent(), alternate.owner)
  assert.equal(await field(v2, '현재 수치').textContent(), '100')
  await click(v2, '피해')
  assert.equal(await field(v2, '현재 수치').textContent(), '80')
  await shot(page, dir, 'new-version')
  const revised = await stats(page)
  assert.equal(revised.playback.inputs, 1)
  assert.equal(revised.playback.recent[0].name, alternate.trigger)
  assert.deepEqual(revised.notes.definitions[0], kit.panels[0])
  assert.equal(await reading(await locate(page, ids['vitals-1'])), 80)
  assert.equal(revised.revision, original.revision)
  const next = await sharing(page)
  const changed = structuredClone(kit)
  changed.panels[0].title = '다른 선언'
  await bad(changed, 'library.collision')
  await shot(page, dir, 'collision')
  await input.setInputFiles(source)
  await next.getByText(/기존 선언 재사용 2개/).waitFor()
  assert.equal(await field(next, 'field-kit@1 · 엔티티 vitals-1-target').inputValue(), alternate.owner)
  await click(next, '등록 취소')
  await click(next, '닫기')
  await settle(page)
  assert.deepEqual((await stats(page)).notes.definitions, revised.notes.definitions)
}
export async function versions(page, dir) {
  const m = await stats(page)
  const current = m.notes.tools.find((t) => t.kind === 'vitals' && t.version === 2)
  assert.ok(current)
  assert.deepEqual(
    m.notes.definitions.map((t) => t.version),
    [1, 2],
  )
  await checkPair(page, dir, alternate, 'original-after-restart')
  await reveal(page, current.id)
  const panel = tool(page, current.id)
  assert.equal(await field(panel, '이름').textContent(), alternate.owner)
  assert.equal(await field(panel, '현재 수치').textContent(), '100')
  await click(panel, '피해')
  assert.equal(await field(panel, '현재 수치').textContent(), '80')
  await shot(page, dir, 'v2-after-restart')
  const after = await stats(page)
  assert.equal(after.playback.inputs, 1)
  assert.equal(after.playback.recent[0].name, alternate.trigger)
  await stamp(dir, 'versions-after-restart', {
    versions: m.notes.definitions.map((t) => t.version),
    playback: after.playback,
  })
}

export const downloadTo = (app) => async (trigger, destination) => {
  await app.evaluate(({ session }, path) => {
    globalThis.libraryDownload = new Promise((resolve) => {
      const timer = setTimeout(() => resolve('no file'), 15000)
      session.defaultSession.once('will-download', (_, item) => {
        item.setSavePath(path)
        item.once('done', (_, state) => {
          clearTimeout(timer)
          resolve(state)
        })
      })
    })
  }, destination)
  await trigger.click()
  assert.equal(await app.evaluate(() => globalThis.libraryDownload), 'completed')
}
