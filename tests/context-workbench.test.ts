import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { inventoryDocument } from '../examples/reactive-context/workbench'
import { openContextTools, type ToolRequest } from '../packages/engine/src/context-tools'
import { set, inherit, literal, read, select } from '../packages/engine/src/context'
import { book } from '../examples/reactive-context/declaration'
import { exportTranslations } from '../packages/engine/src/localization'

const patch: ToolRequest = {
  action: 'override',
  scope: 'previewJa',
  key: 'locale.language',
  value: 'en-US',
  base: 1,
}

test('SDK tools resolve the same scoped paths after a TS, JSON or YAML handoff', () => {
  for (const data of [
    inventoryDocument,
    JSON.parse(JSON.stringify(inventoryDocument)),
    parse(stringify(inventoryDocument, { aliasDuplicateObjects: false })),
  ]) {
    const tools = openContextTools(data)
    const original = JSON.stringify(data)
    const inspection = tools.run({ action: 'inspect', scope: 'play', key: 'locale.language' })
    assert.equal(inspection.node!.provider, 'project')
    assert.deepEqual(inspection.node!.path, ['play', 'project'])
    const trace = tools.run({ action: 'trace', scope: 'previewJa', key: 'inventory.remaining' })
    assert.deepEqual(
      trace.trace!.map((n) => n.key),
      ['inventory.remaining', 'locale.language', 'inventory.count'],
    )
    assert.equal(trace.trace![0].message!.object, 'remaining')
    assert.equal(trace.trace![0].message!.locale, 'ja-JP')
    const before = tools.run({ action: 'preview' }).views!
    const report = tools.run(patch)
    assert.equal(report.revision, 2)
    assert.equal(report.node!.provider, 'previewJa')
    assert.equal(report.node!.value, 'en-US')
    assert.deepEqual(
      report.affected!.map((row) => row.id),
      ['previewJa'],
    )
    assert(report.affected![0].changed.includes('inventory.remaining'))
    assert.equal(report.views![2].values['inventory.remaining'], '2 items left')
    assert.deepEqual(report.views!.slice(0, 2), before.slice(0, 2))
    const saved = tools.document()
    const stale = tools.execute(patch)
    assert(!stale.ok)
    assert.equal(stale.error.code, 'context.revision')
    assert.deepEqual(stale.error.path, ['base'])
    assert.deepEqual(tools.document(), saved)
    const next = openContextTools(saved)
    const inherited = next.run({
      action: 'inherit',
      scope: 'previewJa',
      key: 'locale.language',
      base: 2,
    })
    assert.equal(inherited.node!.provider, 'project')
    assert.equal(inherited.node!.value, 'ko-KR')
    assert.equal(JSON.stringify(data), original)
    assert.equal(tools.run({ ...patch, base: 2 }).revision, 2)
    next.dispose()
    tools.dispose()
    assert.throws(() => tools.run({ action: 'preview' }), /context.disposed/)
  }
})
test('trace reports the executed message and its resolved locale through conditional branches', () => {
  const source = structuredClone(inventoryDocument)
  assert.ok(source.program.derived)
  source.program.derived.push({
    id: 'conditional',
    type: 'string',
    value: select(
      read('ui.theme'),
      {
        dark: book.bind('iron_sword', 'name', literal('en-GB')),
      },
      book.bind('equip', 'label', read('locale.language')),
    ),
  })
  const tools = openContextTools(source)
  const target = 'previewJa'
  const node = (key: string) => tools.run({ action: 'trace', scope: target, key }).node!
  assert.equal(node('subtitle').message?.locale, 'ja-JP')
  const caption = node('conditional').message!
  assert.equal(caption.object, 'iron_sword')
  assert.equal(caption.requested, 'en-GB')
  assert.equal(caption.locale, 'en-US')
  assert.deepEqual(caption.skipped, [{ locale: 'en-GB', reason: 'missing' }])
  tools.run({
    action: 'apply',
    scope: target,
    base: 1,
    changes: [set('locale.subtitleLanguage', 'en-US'), set('ui.theme', 'light')],
  })
  assert.equal(node('subtitle').message?.locale, 'en-US')
  assert.deepEqual(node('subtitle').reads, ['locale.subtitleLanguage'])
  assert.equal(node('conditional').message?.object, 'equip')
  assert.equal(node('conditional').message?.locale, 'ja-JP')
  assert.equal(node('conditional').value, '装備')
  tools.dispose()
})
test('isolated inspection cannot write live, protected, or indirectly connected scopes or elevate its own host rights', () => {
  const tools = openContextTools(inventoryDocument, { access: 'preview' })
  const before = tools.document()
  const sheet = exportTranslations(inventoryDocument.catalog, 'en-US')
  for (const [request, code] of [
    [{ ...patch, scope: 'play' }, 'context.previewOnly'],
    [{ ...patch, scope: 'project' }, 'context.previewOnly'],
    [{ ...patch, key: 'inventory.count', value: 7 }, 'context.scopeKind'],
    [
      {
        action: 'apply',
        base: 1,
        scope: 'previewJa',
        changes: [set('ui.theme', 'light'), set('ui.textScale', 9)],
      },
      'context.range',
    ],
    [{ action: 'import', base: 1, sheet }, 'context.permission'],
  ] as const) {
    const result = tools.execute(request)
    assert(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(tools.document(), before)
  }
  assert.equal(tools.run(patch).revision, 2)
  const nested = openContextTools({
    ...inventoryDocument,
    scopes: [...inventoryDocument.scopes, { id: 'other', kind: 'player', parent: 'previewJa' }],
  })
  assert.throws(() => nested.run(patch), /context.previewOnly/)
  const readonly = openContextTools(before, { access: 'read' })
  assert.throws(() => readonly.run(patch), /context.permission/)
  assert.equal(readonly.run({ action: 'list' }).scopes!.length, 5)
  const fresh = openContextTools(inventoryDocument)
  assert.deepEqual(
    fresh.run({ action: 'apply', scope: 'previewJa', base: 1, changes: [inherit('ui.theme')] }).affected,
    [],
  )
  for (const item of [nested, tools, fresh, readonly]) item.dispose()
})
test('a reviewed sheet is validated and relinked as one revision, while the original source stays intact', () => {
  const tools = openContextTools(inventoryDocument)
  const sheet = structuredClone(tools.run({ action: 'export', locale: 'en-US' }).sheet!)
  const row = sheet.rows.find((r) => r.object === 'iron_sword' && r.field === 'name')!
  row.translation = 'Forged blade'
  const before = tools.document()
  assert.throws(
    () => tools.run({ action: 'import', base: 1, sheet: { ...sheet, rows: [...sheet.rows, row] } }),
    /localization.duplicate/,
  )
  assert.deepEqual(tools.document(), before)
  const result = tools.run({ action: 'import', base: 1, sheet })
  assert.equal(result.revision, 2)
  assert.equal(result.views![1].values['item.name'], 'Forged blade')
  assert.equal(result.views![0].values['item.name'], '철검')
  assert.deepEqual(
    result.affected!.map((row) => row.id),
    ['previewEn'],
  )
  assert.equal(tools.run({ action: 'validate', locale: 'en-US' }).coverage!.approved, 5)
  assert.equal(inventoryDocument.catalog.entries[0].translations['en-US'].text, 'Iron Sword')
  assert.equal(
    openContextTools(tools.document()).run({ action: 'preview' }).views![1].values['item.name'],
    'Forged blade',
  )
  tools.dispose()
})
