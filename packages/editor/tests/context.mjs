import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { run, ready, stats, settle } from './launch.mjs'
import { click, button, tool, download, shot } from './actions.mjs'
import { cli } from '../../cli/tests/process.ts'
import { inventoryDocument } from '../../../examples/reactive-context/workbench.ts'
import { openContextTools } from '../../../src/engine/context-tools/index.ts'

await run(async ({ open, dir, save }) => {
  const page = await open(1520, 940)
  await ready(page)
  await click(page, '도구 추가')
  const dialog = page.getByRole('dialog')
  const add = button(dialog, '컨텍스트 · 번역 추가')
  assert.equal(await add.count(), 1, 'context panel is registered in the editor')
  await add.click()
  await settle(page)
  const panel = tool(page, 'reactive-context-1')
  const field = (label) => panel.getByLabel(label, { exact: true })
  const pick = (key) => field('컨텍스트 키').selectOption(key)
  const view = (id) => panel.locator('[data-preview="' + id + '"]')
  const state = async () => {
    const { revision, generation, playing, time, views, inputs, installations } = await stats(page)
    return {
      revision,
      generation,
      playing,
      time,
      inputs,
      installations,
      instance: views[0]?.instance,
      lang: await page.locator('html').getAttribute('lang'),
    }
  }
  const reply = async () => JSON.parse(await panel.locator('[data-context-response]').textContent())
  const source = stringify(inventoryDocument, { aliasDuplicateObjects: false })
  const file = join(dir, 'forge.yaml')
  await writeFile(file, source)
  const call = (args, code = 0) => cli([...args, '-f', 'forge.yaml', '--project', dir], code)
  const api = openContextTools(inventoryDocument)
  const original = await state()
  assert.equal(original.playing, false)
  assert.ok(original.instance !== undefined && original.generation !== undefined)
  await field('컨텍스트 문서 열기').setInputFiles(file)
  await panel.getByText('forge.yaml', { exact: true }).waitFor()
  for (const [id, line] of [
    ['play', '철검'],
    ['previewEn', '2 items left'],
    ['previewJa', '残り2個'],
  ])
    assert.ok((await view(id).innerText()).includes(line))
  await shot(page, dir, 'contexts')
  assert.ok(
    await view('previewEn')
      .locator('.context-caption')
      .evaluate(
        (el) => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)' && el.offsetHeight < 35,
      ),
  )
  await field('컨텍스트 범위').selectOption('play')
  await pick('locale.language')
  assert.equal(await button(panel, '재정의').isDisabled(), true)
  const hierarchy = panel.locator('.context-tree')
  await hierarchy.locator('summary').click()
  await click(hierarchy, 'previewJa')
  assert.equal(await field('컨텍스트 범위').inputValue(), 'previewJa')
  await hierarchy.locator('summary').click()
  const scope = 'previewJa'
  const target = (key) => ['context', key, '--scope', scope]
  await pick('inventory.remaining')
  await click(panel, '의존성 추적')
  const trace = api.execute({ action: 'trace', scope, key: 'inventory.remaining' })
  assert.deepEqual(await reply(), trace)
  assert.deepEqual(call(['trace', ...target('inventory.remaining')]).value, trace.value)
  assert.equal(trace.value.node.message.locale, 'ja-JP')
  await shot(page, dir, 'dependencies')
  await pick('subtitle')
  await click(panel, '의존성 추적')
  const subtitle = api.execute({ action: 'trace', scope, key: 'subtitle' })
  assert.deepEqual(await reply(), subtitle)
  assert.deepEqual(call(['trace', ...target('subtitle')]).value, subtitle.value)
  assert.equal(subtitle.value.node.message.locale, 'ja-JP')
  await pick('ui.textScale')
  await field('재정의 값').fill('9')
  await click(panel, '재정의')
  const rejection = api.execute({ action: 'override', base: 1, scope, key: 'ui.textScale', value: 9 })
  assert.deepEqual(await reply(), rejection)
  assert.deepEqual(
    call(['override', ...target('ui.textScale'), '--value', '9', '--base', '1'], 1).error,
    rejection.error,
  )
  assert.equal(rejection.error.code, 'context.range')
  assert.deepEqual(
    await download(page, dir, button(panel, '사본 저장'), 'rejected.json'),
    api.document(),
  )
  await shot(page, dir, 'rejected')
  await pick('locale.language')
  await field('재정의 값').selectOption('en-US')
  await click(panel, '재정의')
  const applied = api.execute({
    action: 'override',
    base: 1,
    scope,
    key: 'locale.language',
    value: 'en-US',
  })
  assert.deepEqual(await reply(), applied)
  assert.deepEqual(
    call(['override', ...target('locale.language'), '--value', '"en-US"', '--base', '1']).value,
    applied.value,
  )
  assert.equal(applied.value.node.provider, scope)
  assert.deepEqual(
    applied.value.affected.map((row) => row.id),
    [scope],
  )
  assert.match(await view(scope).innerText(), /2 items left/)
  await shot(page, dir, 'applied')
  await click(panel, '상속 복원')
  const restored = api.execute({ action: 'inherit', base: 2, scope, key: 'locale.language' })
  assert.deepEqual(await reply(), restored)
  assert.equal(restored.value.node.provider, 'project')
  assert.match(await view(scope).innerText(), /남은 아이템 2개/)
  await click(panel, '번역')
  await field('번역 언어').fill('en-US')
  await click(panel, '번역 검증')
  const validation = api.execute({ action: 'validate', locale: 'en-US' })
  assert.deepEqual(await reply(), validation)
  assert.equal(validation.value.coverage.approved, 5)
  const sheet = await download(page, dir, button(panel, '번역 내보내기'), 'sheet.json')
  assert.deepEqual(sheet, api.run({ action: 'export', locale: 'en-US' }).sheet)
  const send = async (data) => {
    await field('번역 가져오기').setInputFiles({
      name: 'review.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
    await settle(page)
  }
  const bad = { ...sheet, rows: [...sheet.rows, sheet.rows[0]] }
  await send(bad)
  await panel.getByRole('alert').filter({ hasText: 'localization.duplicate' }).waitFor()
  assert.deepEqual(await reply(), api.execute({ action: 'import', base: 3, sheet: bad }))
  sheet.rows[0].translation = 'Steel Blade'
  await send(sheet)
  await panel.getByText('Steel Blade', { exact: true }).first().waitFor()
  assert.deepEqual(await reply(), api.execute({ action: 'import', base: 3, sheet }))
  await shot(page, dir, 'translations')
  const edited = await download(page, dir, button(panel, '사본 저장'), 'edited.json')
  assert.deepEqual(edited, api.document())
  await click(panel, '범위')
  assert.match(await view('previewEn').innerText(), /Steel Blade/)
  assert.equal(await readFile(file, 'utf8'), source)
  const after = await state()
  assert.deepEqual(after, original)
  await save('parity', { original, after, trace, subtitle, rejection, applied, restored, validation })
  api.dispose()
  console.log('Context panel: SDK, CLI, editor parity, rejection, translation and play isolation passed')
})
