import assert from 'node:assert/strict'
import { definePanel } from '@everlight/editor/project'
import { run, stats } from '../launch.mjs'
import { button, click, tool, download, shot, reveal, add } from '../actions.mjs'
import { importPanels, emptyBrowser } from './composer-steps.mjs'
import { field, fill, select } from './steps.mjs'

await run(async ({ open, dir, save }) => {
  const page = await emptyBrowser(open)
  const before = await stats(page)
  const property = (id, kind, label, field, options = {}) => ({
    id,
    kind,
    label,
    binding: { source: 'property', field },
    ...options,
  })
  const instrument = definePanel({
    id: 'instrument',
    title: '계기판',
    rows: [
      property('strength', 'number', '단계', 'strength', { min: 10, max: 20 }),
      property('display', 'value', '표시 중', 'mode'),
      property('mode', 'select', '방식', 'mode', { options: ['낮', '밤'] }),
      property('alarm', 'toggle', '경보', 'alarm'),
      property('caption', 'text', '별칭', 'caption'),
    ],
  })
  await importPanels(page, [instrument])
  await add(page, '계기판 v1')
  const a = tool(page, 'instrument-1')
  const value = field(a, '단계')
  await value.fill('1')
  await a.getByText(/settings.range/).waitFor({ timeout: 2500 })
  assert.ok(await button(a, '설정 적용').isDisabled())
  await value.fill('')
  await a.getByText(/settings.number/).waitFor()
  await shot(page, dir, 'incomplete')
  assert.equal(await value.inputValue(), '')
  assert.equal((await stats(page)).pending, 1)
  await value.fill('16')
  await select(a, '방식', '밤')
  await field(a, '경보').check()
  await fill(a, '별칭', '선체')
  await shot(page, dir, 'preview')
  assert.equal(await field(a, '표시 중').textContent(), '밤')
  await click(a, '설정 적용')
  const changed = await stats(page)
  assert.equal(changed.pending, 0)
  assert.equal(changed.revision, before.revision)
  const expected = { strength: 16, mode: '밤', alarm: true, caption: '선체' }
  const check = (notes) =>
    assert.deepEqual(notes.tools.find((t) => t.id === 'instrument-1').properties, expected)
  check(changed.notes)
  await value.fill('17')
  await click(a, '설정 취소')
  assert.equal(await value.inputValue(), '16')
  await add(page, '계기판 v1')
  const b = tool(page, 'instrument-2')
  assert.equal(await field(b, '단계').inputValue(), '')
  assert.equal(await field(b, '경보').isChecked(), false)
  await reveal(page, 'instrument-1')
  assert.equal(await field(a, '별칭').inputValue(), '선체')
  await shot(page, dir, 'isolated')
  const data = await download(page, dir, button(page, '배치 저장'), 'settings.editor.json')
  check(data.notes)
  await save('verified', {
    initialRevision: before.revision,
    afterRevision: (await stats(page)).revision,
    expected,
  })
  console.log('PASS typed per-instance settings, range, incomplete input, apply, cancel and save', dir)
})
